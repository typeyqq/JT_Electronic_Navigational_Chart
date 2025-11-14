# -*- coding: utf-8 -*-
"""
音频转大模型交互工具
将音频文件导入、转换为文本，然后发送给大模型并显示响应结果
"""

import os
import sys
import json
import base64
import wave
import requests
import argparse
import logging
from io import BytesIO
from pathlib import Path

# 配置日志
logging.basicConfig(level=logging.INFO, 
                    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger('AudioToLLM')

# 为Python 3.13提供aifc和audioop模块的替代实现（从chinese_speech_recognition.py复制）
# 处理aifc模块
try:
    import aifc
except ImportError:
    # 创建一个最小的aifc替代模块
    import wave
    class DummyAifc:
        class Error(Exception):
            pass
        
        def open(self, file, mode=None):
            # 使用wave模块作为替代
            print("Warning: aifc module is not available in Python 3.13. Using wave as fallback.")
            return wave.open(file, mode)
    
    # 将虚拟模块添加到sys.modules
    sys.modules['aifc'] = DummyAifc()
    import aifc

# 处理audioop模块
try:
    import audioop
except ImportError:
    # 创建一个最小的audioop替代模块
    import numpy as np
    class DummyAudioop:
        @staticmethod
        def avg(data, width):
            if width == 1:
                arr = np.frombuffer(data, dtype=np.int8)
            elif width == 2:
                arr = np.frombuffer(data, dtype=np.int16)
            elif width == 4:
                arr = np.frombuffer(data, dtype=np.int32)
            else:
                raise ValueError("Unsupported width")
            return int(np.mean(np.abs(arr)))
        
        @staticmethod
        def rms(data, width):
            if width == 1:
                arr = np.frombuffer(data, dtype=np.int8)
            elif width == 2:
                arr = np.frombuffer(data, dtype=np.int16)
            elif width == 4:
                arr = np.frombuffer(data, dtype=np.int32)
            else:
                raise ValueError("Unsupported width")
            return int(np.sqrt(np.mean(np.square(arr))))
        
        @staticmethod
        def lin2lin(data, width, newwidth):
            # 简化实现，只支持基本转换
            return data
        
        @staticmethod
        def mul(data, width, factor):
            if width == 1:
                arr = np.frombuffer(data, dtype=np.int8)
                result = (arr * factor).astype(np.int8)
            elif width == 2:
                arr = np.frombuffer(data, dtype=np.int16)
                result = (arr * factor).astype(np.int16)
            elif width == 4:
                arr = np.frombuffer(data, dtype=np.int32)
                result = (arr * factor).astype(np.int32)
            else:
                raise ValueError("Unsupported width")
            return result.tobytes()
        
        @staticmethod
        def bias(data, width, bias):
            if width == 1:
                arr = np.frombuffer(data, dtype=np.int8)
                result = (arr + bias).astype(np.int8)
            elif width == 2:
                arr = np.frombuffer(data, dtype=np.int16)
                result = (arr + bias).astype(np.int16)
            elif width == 4:
                arr = np.frombuffer(data, dtype=np.int32)
                result = (arr + bias).astype(np.int32)
            else:
                raise ValueError("Unsupported width")
            return result.tobytes()
        
        @staticmethod
        def ratecv(data, width, channels, inrate, outrate, state, weight=None):
            """改变音频的采样率"""
            import numpy as np
            
            # 将字节数据转换为numpy数组
            if width == 1:
                dtype = np.int8
            elif width == 2:
                dtype = np.int16
            elif width == 4:
                dtype = np.int32
            else:
                raise ValueError("Unsupported width")
            
            # 重塑为通道数的数组
            arr = np.frombuffer(data, dtype=dtype)
            if channels > 1:
                arr = arr.reshape(-1, channels)
            
            # 计算重采样后的长度
            orig_length = len(arr)
            new_length = int(orig_length * outrate / inrate)
            
            # 使用线性插值进行重采样
            # 创建原始索引和目标索引
            orig_indices = np.arange(orig_length)
            new_indices = np.linspace(0, orig_length - 1, new_length)
            
            # 对每个通道进行重采样
            if channels > 1:
                resampled = np.zeros((new_length, channels), dtype=dtype)
                for ch in range(channels):
                    resampled[:, ch] = np.interp(new_indices, orig_indices, arr[:, ch])
                resampled = resampled.flatten()
            else:
                resampled = np.interp(new_indices, orig_indices, arr)
            
            # 将numpy数组转换回字节
            resampled_bytes = resampled.astype(dtype).tobytes()
            
            # 返回重采样的数据和新的状态
            # 在这个简化实现中，状态始终为空
            return resampled_bytes, None
    
    # 将虚拟模块添加到sys.modules
    sys.modules['audioop'] = DummyAudioop()
    import audioop

# 添加speech_recognition库到路径
sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'speech_recognition-master'))

# 导入SpeechRecognition库
try:
    import speech_recognition as sr
    WHISPER_AVAILABLE = True
except ImportError:
    logger.warning('SpeechRecognition库未找到，将使用外部服务进行语音识别')
    WHISPER_AVAILABLE = False

# 导入pydub库用于音频格式转换
try:
    from pydub import AudioSegment
    PYDUBC_AVAILABLE = True
except ImportError:
    logger.warning('pydub库未找到，只能处理WAV格式音频')
    PYDUBC_AVAILABLE = False

# Ollama API配置
OLLAMA_API_URL = 'http://localhost:11434/api/chat'
MODEL_NAME = 'qwen3:8b'  # 用户部署的模型名称

class AudioToLLM:
    def __init__(self):
        """初始化音频到大模型的转换器"""
        if WHISPER_AVAILABLE:
            self.recognizer = sr.Recognizer()
        else:
            self.recognizer = None
    
    def load_audio_file(self, file_path):
        """加载音频文件并转换为AudioData对象"""
        file_path = Path(file_path)
        if not file_path.exists():
            raise FileNotFoundError(f"音频文件不存在: {file_path}")
        
        # 读取文件内容
        with open(file_path, 'rb') as f:
            audio_bytes = f.read()
        
        return self._bytes_to_audio_data(audio_bytes)
    
    def _bytes_to_audio_data(self, audio_bytes):
        """将字节数据转换为SpeechRecognition的AudioData对象"""
        if not WHISPER_AVAILABLE:
            raise ImportError('SpeechRecognition库未找到，无法处理音频')
            
        try:
            # 尝试直接使用wave模块读取（WAV格式）
            try:
                audio_io = BytesIO(audio_bytes)
                with wave.open(audio_io, 'rb') as wf:
                    sample_rate = wf.getframerate()
                    sample_width = wf.getsampwidth()
                    frames = wf.readframes(wf.getnframes())
                      
                audio_data = sr.AudioData(frames, sample_rate, sample_width)
                logger.info(f'成功加载WAV格式，采样率: {sample_rate}Hz，采样宽度: {sample_width}bytes')
                return audio_data
            except Exception as wav_error:
                logger.info(f'不是标准WAV文件，尝试格式转换: {str(wav_error)}')
                
                # 尝试使用pydub进行格式转换
                if not PYDUBC_AVAILABLE:
                    raise Exception('需要安装pydub库来处理非WAV格式音频')
                    
                try:
                    # 尝试使用BytesIO直接处理
                    try:
                        audio_io = BytesIO(audio_bytes)
                        audio_segment = AudioSegment.from_file(audio_io)  # 自动检测格式
                        logger.info('使用BytesIO成功加载音频')
                    except Exception as io_error:
                        logger.warning(f'BytesIO加载失败: {str(io_error)}')
                        # 创建临时文件保存音频数据
                        temp_audio_path = 'temp_audio.bin'
                        with open(temp_audio_path, 'wb') as f:
                            f.write(audio_bytes)
                          
                        # 尝试自动检测格式加载音频
                        try:
                            audio_segment = AudioSegment.from_file(temp_audio_path)  # 自动检测格式
                            logger.info('从临时文件成功加载音频')
                        except Exception as auto_detect_error:
                            logger.warning(f'自动检测格式失败: {str(auto_detect_error)}')
                            # 尝试几种常见格式
                            common_formats = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']
                            conversion_success = False
                              
                            for fmt in common_formats:
                                try:
                                    audio_segment = AudioSegment.from_file(temp_audio_path, format=fmt)
                                    conversion_success = True
                                    logger.info(f'成功加载为{fmt}格式')
                                    break
                                except Exception as fmt_error:
                                    logger.debug(f'加载为{fmt}失败: {str(fmt_error)}')
                                    continue
                              
                            # 清理临时文件
                            if os.path.exists(temp_audio_path):
                                os.remove(temp_audio_path)
                              
                            if not conversion_success:
                                supported_formats_str = ', '.join(common_formats)
                                raise Exception(f'无法识别音频格式，请尝试以下格式：{supported_formats_str}')
                          
                        # 清理临时文件
                        if os.path.exists(temp_audio_path):
                            os.remove(temp_audio_path)
                      
                    # 转换为WAV格式并获取原始数据
                    wav_io = BytesIO()
                    audio_segment.export(wav_io, format="wav")
                    wav_io.seek(0)
                      
                    # 读取转换后的WAV数据
                    with wave.open(wav_io, 'rb') as wf:
                        sample_rate = wf.getframerate()
                        sample_width = wf.getsampwidth()
                        frames = wf.readframes(wf.getnframes())
                      
                    # 创建AudioData对象
                    audio_data = sr.AudioData(frames, sample_rate, sample_width)
                    logger.info(f'成功转换为AudioData，采样率: {sample_rate}Hz')
                      
                    return audio_data
                except Exception as conversion_error:
                    logger.error(f'音频格式转换错误: {str(conversion_error)}')
                    raise Exception(f'音频格式转换失败: {str(conversion_error)}')
        except Exception as e:
            logger.error(f'将字节转换为AudioData时出错: {str(e)}')
            raise
    
    def transcribe_audio(self, audio_data):
        """使用Whisper模型进行语音识别"""
        if not WHISPER_AVAILABLE:
            raise ImportError('SpeechRecognition库未找到，无法进行语音识别')
            
        try:
            # 使用Whisper模型进行识别，指定语言为中文
            result = self.recognizer.recognize_whisper(
                audio_data,
                model="small",
                language="chinese",
                show_dict=False
            )
            logger.info(f'语音识别成功: {result}')
            
            # 检查识别结果是否为空
            if not result or result.strip() == '':
                logger.warning('Whisper返回空结果')
                return '未能识别出有效内容'
            
            return result
        except sr.UnknownValueError:
            logger.warning('Whisper无法理解音频内容')
            return '未能识别出有效内容'
        except sr.RequestError as e:
            logger.error(f'无法从Whisper模型获取结果: {str(e)}')
            return f'Whisper模型错误: {str(e)}'
        except Exception as e:
            logger.error(f'识别过程中发生意外错误: {str(e)}')
            return f'识别过程中发生错误: {str(e)}'
    
    def call_llm(self, prompt_text, system_prompt=None):
        """调用Ollama大模型并获取响应"""
        # 获取全局模型名称
        global MODEL_NAME
        logger.info(f'调用大模型{MODEL_NAME}，提示词长度: {len(prompt_text)}字符')
        
        # 准备请求数据
        messages = []
        
        # 添加系统提示词（如果有）
        if system_prompt:
            messages.append({
                'role': 'system',
                'content': system_prompt
            })
        
        # 添加用户提示词
        messages.append({
            'role': 'user',
            'content': prompt_text
        })
        
        request_data = {
            'model': MODEL_NAME,
            'messages': messages,
            'stream': False  # 非流式响应
        }
        
        try:
            # 发送请求到Ollama API
            response = requests.post(
                OLLAMA_API_URL,
                json=request_data,
                headers={'Content-Type': 'application/json'},
                timeout=60  # 设置60秒超时
            )
            
            # 检查响应状态
            if response.status_code != 200:
                raise Exception(f'Ollama API请求失败，状态码: {response.status_code}，响应: {response.text}')
            
            # 解析响应
            response_json = response.json()
            
            # 提取回复内容
            if response_json and 'message' in response_json and 'content' in response_json['message']:
                reply = response_json['message']['content']
                logger.info('大模型响应成功')
                return reply
            else:
                raise Exception('大模型响应格式不正确')
                
        except requests.ConnectionError:
            logger.error('无法连接到Ollama服务，请确认服务已启动')
            raise Exception('无法连接到Ollama服务，请确认服务已在localhost:11434端口运行')
        except requests.Timeout:
            logger.error('Ollama服务请求超时')
            raise Exception('Ollama服务请求超时，请检查服务是否正常运行')
        except Exception as e:
            logger.error(f'调用大模型时出错: {str(e)}')
            raise
    
    def process_audio_to_llm(self, audio_path, system_prompt=None):
        """完整流程：加载音频、语音识别、调用大模型"""
        print(f'\n=== 开始处理音频文件: {audio_path} ===')
        
        try:
            # 1. 加载音频文件
            print('1. 正在加载音频文件...')
            audio_data = self.load_audio_file(audio_path)
            print('音频文件加载成功！')
            
            # 2. 进行语音识别
            print('2. 正在进行语音识别...')
            text = self.transcribe_audio(audio_data)
            print(f'语音识别结果: {text}')
            
            # 3. 调用大模型
            print('3. 正在调用大模型...')
            llm_response = self.call_llm(text, system_prompt)
            
            # 4. 显示结果
            print('\n=== 大模型响应 ===')
            print(llm_response)
            
            return {
                'success': True,
                'audio_path': audio_path,
                'transcription': text,
                'llm_response': llm_response
            }
            
        except Exception as e:
            print(f'处理过程中发生错误: {str(e)}')
            logger.error(f'处理音频文件失败: {str(e)}')
            return {
                'success': False,
                'audio_path': audio_path,
                'error': str(e)
            }

def list_audio_files(directory='.'):
    """列出目录中的音频文件"""
    audio_extensions = ['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.aac', '.wma']
    audio_files = []
    
    for file in os.listdir(directory):
        if any(file.lower().endswith(ext) for ext in audio_extensions):
            audio_files.append(os.path.abspath(os.path.join(directory, file)))
    
    return audio_files

def main():
    """主函数"""
    global MODEL_NAME
    parser = argparse.ArgumentParser(description='音频转大模型交互工具')
    parser.add_argument('--audio', type=str, help='音频文件路径')
    parser.add_argument('--list', action='store_true', help='列出当前目录中的音频文件')
    parser.add_argument('--model', type=str, default=MODEL_NAME, help='Ollama模型名称')
    parser.add_argument('--system-prompt', type=str, help='系统提示词')
    
    args = parser.parse_args()
    
    # 如果请求列出音频文件
    if args.list:
        print('当前目录中的音频文件:')
        audio_files = list_audio_files('.')
        if not audio_files:
            print('未找到音频文件')
        else:
            for i, file in enumerate(audio_files):
                print(f'{i+1}. {file}')
        return
    
    # 如果没有提供音频文件路径
    if not args.audio:
        print('请提供音频文件路径，使用 --audio 参数')
        print('示例: python audio_to_llm.py --audio your_audio_file.wav')
        print('使用 --list 参数查看当前目录中的音频文件')
        return
    
    # 如果指定了不同的模型
    if args.model != MODEL_NAME:
        MODEL_NAME = args.model
        print(f'使用指定的大模型: {MODEL_NAME}')
    
    # 初始化转换器
    converter = AudioToLLM()
    
    # 处理音频并调用大模型
    result = converter.process_audio_to_llm(args.audio, args.system_prompt)
    
if __name__ == '__main__':
    main()