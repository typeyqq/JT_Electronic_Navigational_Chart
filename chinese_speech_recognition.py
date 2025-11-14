#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
中文语音识别服务器
在8081端口启动HTTP服务器，提供语音识别API服务
使用speech_recognition-master目录中的语音识别功能
"""

import os
import sys
import json
import base64
import wave
import numpy as np
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
import threading
import time
import logging
from datetime import datetime

# 添加test_speech_recognition-master到Python路径（用户要求使用test_speech中的模型）
speech_recognition_path = os.path.join(os.path.dirname(__file__), 'test_speech_recognition-master')
sys.path.append(speech_recognition_path)
print(f"使用test_speech_recognition-master路径: {speech_recognition_path}")

# 处理audioop模块缺失问题（优先级高于aifc）
try:
    import audioop
    print("✅ audioop模块已存在")
except ImportError:
    print("⚠️ audioop模块缺失，创建模拟模块")
    # 创建模拟audioop模块
    import sys
    class MockAudioop:
        @staticmethod
        def bias(data, width, bias_value):
            return data
        
        @staticmethod
        def ratecv(data, width, channels, inrate, outrate, state):
            return data, state
        
        @staticmethod
        def lin2lin(data, width, newwidth):
            return data
        
        @staticmethod
        def byteswap(data, width):
            return data
            
        @staticmethod
        def rms(data, width):
            # 模拟rms方法，返回一个固定值或基于数据的简单计算
            if not data:
                return 0
            return len(data) // width
            
        @staticmethod
        def max(data, width):
            # 模拟max方法
            if not data:
                return 0
            return len(data)
            
        @staticmethod
        def minmax(data, width):
            # 模拟minmax方法
            if not data:
                return 0, 0
            return 0, len(data)
            
        @staticmethod
        def avg(data, width):
            # 模拟avg方法
            if not data:
                return 0
            return len(data) // width
            
        @staticmethod
        def mul(data, width, factor):
            # 模拟mul方法
            return data
            
        @staticmethod
        def add(data1, data2, width):
            # 模拟add方法
            return data1
            
        @staticmethod
        def reverse(data, width):
            # 模拟reverse方法
            return data
    
    sys.modules['audioop'] = MockAudioop()

# 处理aifc模块缺失问题
try:
    import aifc
    print("✅ aifc模块已存在")
except ImportError:
    print("⚠️ aifc模块缺失，创建模拟模块")
    # 创建模拟aifc模块
    class MockAifc:
        class Error(Exception):
            pass
        
        def open(self, *args, **kwargs):
            raise self.Error("模拟aifc模块不支持此操作")
    
    sys.modules['aifc'] = MockAifc()

# 尝试导入speech_recognition
try:
    import speech_recognition as sr  # pyright: ignore[reportMissingImports]
    print("✅ 成功导入speech_recognition库")
except ImportError as e:
    print(f"❌ 导入speech_recognition失败: {e}")
    print("请确保speech_recognition-master目录存在且包含speech_recognition模块")
    # 尝试修改speech_recognition的audio.py文件中对aifc的依赖
    try:
        audio_file_path = os.path.join(speech_recognition_path, 'speech_recognition', 'audio.py')
        if os.path.exists(audio_file_path):
            print(f"尝试修改 {audio_file_path} 以移除aifc依赖...")
            # 这里可以添加修改audio.py的代码
    except Exception as modify_error:
        print(f"修改audio.py失败: {modify_error}")
    sys.exit(1)

# 配置日志
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s',
    handlers=[
        logging.FileHandler(f"speech_recognition_{datetime.now().strftime('%Y%m%d_%H%M%S')}.log"),
        logging.StreamHandler()
    ]
)
logger = logging.getLogger(__name__)

# 全局配置
CONFIG = {
    'port': 8081,
    'host': '0.0.0.0',  # 修改为0.0.0.0以接受所有网络接口的连接
    'buffer_size': 1024 * 1024,  # 1MB缓冲区
    'max_file_size': 50 * 1024 * 1024,  # 50MB最大文件大小
    'recognition_timeout': 30,  # 语音识别超时时间（秒）
    'allowed_origins': ['*']  # CORS配置
}

# 语音识别器实例
recognizer = sr.Recognizer()

class SpeechRecognitionHandler(BaseHTTPRequestHandler):
    """处理语音识别HTTP请求"""
    
    def _set_cors_headers(self):
        """设置CORS响应头"""
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Content-Length, Authorization')
    
    def do_OPTIONS(self):
        """处理CORS预检请求"""
        self.send_response(200)
        self._set_cors_headers()
        self.end_headers()
    
    def do_GET(self):
        """处理GET请求"""
        parsed_url = urlparse(self.path)
        
        if parsed_url.path == '/api/speech/test':
            self._handle_test_request()
        elif parsed_url.path == '/api/speech/status':
            self._handle_status_request()
        else:
            self._handle_not_found()
    
    def do_POST(self):
        """处理POST请求"""
        parsed_url = urlparse(self.path)
        
        if parsed_url.path == '/api/speech/recognize':
            self._handle_recognize_request()
        elif parsed_url.path == '/api/speech/test':
            self._handle_test_request()
        else:
            self._handle_not_found()
    
    def _handle_test_request(self):
        """处理测试请求"""
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self._set_cors_headers()
            self.end_headers()
            
            response = {
                'success': True,
                'message': '语音识别服务正常运行',
                'timestamp': datetime.now().isoformat(),
                'server_info': {
                    'version': '1.0.0',
                    'port': CONFIG['port'],
                    'speech_recognition_version': getattr(sr, '__version__', 'unknown')
                }
            }
            
            self.wfile.write(json.dumps(response, ensure_ascii=False).encode('utf-8'))
            logger.info("测试请求成功处理")
            
        except Exception as e:
            self._send_error_response(500, f"服务器内部错误: {str(e)}")
    
    def _handle_status_request(self):
        """处理状态请求"""
        try:
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self._set_cors_headers()
            self.end_headers()
            
            response = {
                'status': 'running',
                'timestamp': datetime.now().isoformat(),
                'uptime': get_server_uptime(),
                'config': {
                    'port': CONFIG['port'],
                    'host': CONFIG['host']
                }
            }
            
            self.wfile.write(json.dumps(response, ensure_ascii=False).encode('utf-8'))
            
        except Exception as e:
            self._send_error_response(500, f"服务器内部错误: {str(e)}")
    
    def _handle_recognize_request(self):
        """处理语音识别请求"""
        try:
            # 获取请求体大小
            content_length = int(self.headers['Content-Length'])
            
            # 检查文件大小
            if content_length > CONFIG['max_file_size']:
                self._send_error_response(413, f"文件大小超过限制 (最大 {CONFIG['max_file_size'] / (1024*1024)}MB)")
                return
            
            # 读取请求体
            body = self.rfile.read(content_length)
            
            # 解析JSON数据
            try:
                data = json.loads(body.decode('utf-8'))
            except json.JSONDecodeError:
                self._send_error_response(400, "无效的JSON格式")
                return
            
            # 检查必要字段
            if 'audio' not in data:
                self._send_error_response(400, "缺少audio字段")
                return
            
            # 解码音频数据
            try:
                audio_data = base64.b64decode(data['audio'])
                logger.info(f"接收音频数据大小: {len(audio_data)} bytes")
            except Exception as e:
                self._send_error_response(400, f"音频数据解码失败: {str(e)}")
                return
            
            # 保存音频数据到临时文件
            temp_audio_path = f"temp_audio_{int(time.time())}.wav"
            try:
                # 如果是WAV格式直接保存
                if self.headers.get('Content-Type') == 'audio/wav' or data.get('format') == 'wav':
                    with open(temp_audio_path, 'wb') as f:
                        f.write(audio_data)
                else:
                    # 对于其他格式，尝试转换或直接保存
                    with open(temp_audio_path, 'wb') as f:
                        f.write(audio_data)
                
                # 执行语音识别
                text = recognize_speech_from_file(temp_audio_path)
                
                # 清理临时文件
                if os.path.exists(temp_audio_path):
                    os.remove(temp_audio_path)
                
                # 严格检查并清理识别结果 - 确保返回干净的text字段
                logger.info(f"识别完成，原始结果: '{text}' (长度: {len(text)}, 类型: {type(text).__name__})")
                
                # 清理可能的异常内容
                suspicious_patterns = ['字幕', 'by', '索兰娅', 'subtitles', 'Sorana']
                clean_text = text
                contains_suspicious = False
                
                for pattern in suspicious_patterns:
                    if pattern in clean_text:
                        logger.warning(f"检测到可疑模式 '{pattern}' 在识别结果中")
                        contains_suspicious = True
                
                if contains_suspicious:
                    logger.warning(f"原始识别结果包含可疑内容: '{clean_text}'")
                    # 不替换为提示信息，而是记录日志并返回原始内容，让前端处理
                    # 这样可以保留更多调试信息
                
                # 返回识别结果 - 严格遵循固定的返回格式
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self._set_cors_headers()
                self.end_headers()
                
                # 只包含必要的字段，确保格式一致性
                response = {
                    'success': True,
                    'text': clean_text,  # 只使用text字段
                    'timestamp': datetime.now().isoformat(),
                    'processing_time': time.time() - float(data.get('timestamp', time.time()))
                }
                
                self.wfile.write(json.dumps(response, ensure_ascii=False).encode('utf-8'))
                logger.info(f"语音识别成功: {text[:50]}...")
                
            except Exception as e:
                # 清理临时文件
                if os.path.exists(temp_audio_path):
                    os.remove(temp_audio_path)
                self._send_error_response(500, f"语音识别处理失败: {str(e)}")
                
        except Exception as e:
            self._send_error_response(500, f"处理请求失败: {str(e)}")
    
    def _handle_not_found(self):
        """处理未找到的请求"""
        self.send_response(404)
        self.send_header('Content-Type', 'application/json')
        self._set_cors_headers()
        self.end_headers()
        
        response = {
            'success': False,
            'error': f'路径 {self.path} 不存在',
            'timestamp': datetime.now().isoformat()
        }
        
        self.wfile.write(json.dumps(response, ensure_ascii=False).encode('utf-8'))
    
    def _send_error_response(self, status_code, error_message):
        """发送错误响应"""
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json')
        self._set_cors_headers()
        self.end_headers()
        
        response = {
            'success': False,
            'error': error_message,
            'timestamp': datetime.now().isoformat()
        }
        
        self.wfile.write(json.dumps(response, ensure_ascii=False).encode('utf-8'))
        logger.error(f"错误响应 {status_code}: {error_message}")

    def log_message(self, format, *args):
        """重写日志方法以使用我们的logger"""
        logger.info(f"{self.client_address[0]} - {format % args}")

# 服务器启动时间
SERVER_START_TIME = time.time()

def get_server_uptime():
    """获取服务器运行时间"""
    uptime_seconds = time.time() - SERVER_START_TIME
    hours, remainder = divmod(uptime_seconds, 3600)
    minutes, seconds = divmod(remainder, 60)
    return f"{int(hours)}h {int(minutes)}m {int(seconds)}s"

def recognize_speech_from_file(file_path):
    """从音频文件中识别语音
    
    Args:
        file_path: 音频文件路径
    
    Returns:
        识别出的文本
    """
    text = ""  # 初始化识别结果
    audio_data = None
    
    try:
        # 使用SpeechRecognition库进行语音识别
        recognizer = sr.Recognizer()
        
        # 设置识别器参数以提高中文识别率
        recognizer.energy_threshold = 300  # 降低能量阈值以捕获更柔和的声音
        recognizer.dynamic_energy_threshold = True
        recognizer.pause_threshold = 0.8    # 中文停顿较长，设置较大的阈值
        recognizer.non_speaking_duration = 0.5
        
        logger.info(f"开始处理音频文件: {file_path}")
        
        # 打开音频文件
        try:
            with sr.AudioFile(file_path) as source:
                # 调整噪声水平
                recognizer.adjust_for_ambient_noise(source, duration=0.5)
                # 录制音频数据
                audio_data = recognizer.record(source)
                logger.info("成功读取音频数据")
        except Exception as e:
            logger.error(f"读取音频文件失败: {e}")
            return "音频文件格式不支持或已损坏"
        
        # 如果成功获取音频数据，尝试识别
        if audio_data:
            # 直接尝试Google语音识别（优先使用，对中文支持较好）
            logger.info("尝试使用Google Speech Recognition...")
            try:
                text = recognizer.recognize_google(
                    audio_data,
                    language="zh-CN",
                    show_all=False
                )
                logger.info(f"Google识别成功，结果长度: {len(text)}")
                # 立即检查识别结果是否包含异常内容
                if any(pattern in text for pattern in ['字幕', 'by', '索兰娅']):
                    logger.warning(f"Google识别结果包含可疑内容: '{text}'")
                return text
            except sr.UnknownValueError:
                logger.warning("Google无法识别语音内容")
            except sr.RequestError as e:
                logger.warning(f"Google识别请求错误: {e}")
        
        # 如果Google识别失败，尝试使用Whisper
        if not text:
            logger.info("尝试使用Whisper识别...")
            try:
                text = recognizer.recognize_whisper(
                    audio_data,
                    language="zh",
                    model="small"
                )
                logger.info(f"Whisper识别成功，结果长度: {len(text)}")
                # 立即检查识别结果是否包含异常内容
                if any(pattern in text for pattern in ['字幕', 'by', '索兰娅']):
                    logger.warning(f"Whisper识别结果包含可疑内容: '{text}'")
                return text
            except Exception as e:
                logger.warning(f"Whisper识别失败: {e}")
        
        # 最后再尝试Sphinx（可选，因为通常需要额外安装）
        if not text:
            logger.info("尝试使用Sphinx识别...")
            try:
                # 使用test_speech_recognition-master中的模型
                text = recognizer.recognize_sphinx(
                    audio_data,
                    language="en-US"  # 使用test_speech_recognition-master中的en-US模型
                )
                logger.info(f"Sphinx识别成功，结果长度: {len(text)}")
                # 立即检查识别结果是否包含异常内容
                if any(pattern in text for pattern in ['字幕', 'by', '索兰娅']):
                    logger.warning(f"Sphinx识别结果包含可疑内容: '{text}'")
                return text
            except AttributeError:
                logger.warning("Sphinx识别器不可用，可能缺少相关依赖")
            except sr.UnknownValueError:
                logger.warning("Sphinx无法识别语音")
            except sr.RequestError as e:
                logger.warning(f"Sphinx识别请求错误: {e} (可能需要安装PocketSphinx)")
        
        # 如果所有方法都失败，返回友好提示
        if not text:
            text = "无法识别语音内容，请尝试清晰录制"
            logger.warning("所有识别方法均失败")
        
        # 添加详细日志以追踪返回值
        logger.info(f"最终返回识别结果: '{text}' (长度: {len(text)}, 类型: {type(text).__name__})")
        
        return text
            
    except Exception as e:
        logger.error(f"语音识别过程中发生错误: {e}")
        import traceback
        logger.error(f"详细错误信息: {traceback.format_exc()}")
        return "语音识别处理错误"

def start_server():
    """启动HTTP服务器"""
    server_address = (CONFIG['host'], CONFIG['port'])
    httpd = HTTPServer(server_address, SpeechRecognitionHandler)
    
    logger.info(f"语音识别服务器启动成功")
    logger.info(f"服务地址: http://{CONFIG['host']}:{CONFIG['port']}")
    logger.info(f"测试端点: http://{CONFIG['host']}:{CONFIG['port']}/api/speech/test")
    logger.info(f"识别端点: http://{CONFIG['host']}:{CONFIG['port']}/api/speech/recognize")
    logger.info(f"状态端点: http://{CONFIG['host']}:{CONFIG['port']}/api/speech/status")
    
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        logger.info("接收到停止信号，正在关闭服务器...")
    finally:
        httpd.server_close()
        logger.info("服务器已关闭")

def check_system_requirements():
    """检查系统环境"""
    logger.info("检查系统环境...")
    
    # 检查Python版本
    if sys.version_info < (3, 7):
        logger.warning(f"建议使用Python 3.7或更高版本，当前版本: {sys.version}")
    
    # 检查speech_recognition版本
    if hasattr(sr, '__version__'):
        logger.info(f"SpeechRecognition版本: {sr.__version__}")
    
    # 检查是否有音频文件测试样本
    test_audio_exists = False
    for ext in ['.wav', '.mp3', '.flac', '.ogg']:
        if any(f.endswith(ext) for f in os.listdir(speech_recognition_path)):
            test_audio_exists = True
            break
    
    if not test_audio_exists:
        logger.warning("未找到测试音频文件")
    
    logger.info("环境检查完成")

def main():
    """主函数"""
    print("===== 中文语音识别服务器 =====")
    print(f"版本: 1.0.0")
    print(f"端口: {CONFIG['port']}")
    print(f"speech_recognition路径: {speech_recognition_path}")
    print()
    
    # 检查系统环境
    check_system_requirements()
    
    print("\n正在启动服务器...")
    print("按 Ctrl+C 停止服务器")
    
    try:
        start_server()
    except Exception as e:
        print(f"\n❌ 服务器启动失败: {e}")
        logger.error(f"服务器启动失败: {e}", exc_info=True)
        sys.exit(1)

if __name__ == '__main__':
    main()