/**
 * 电子海图语音控制模块
 * 提供语音输入和语音输出功能
 */

// 语音识别配置
const speechRecognitionConfig = {
    // 使用新的Python语音识别服务
    apiBaseUrl: 'http://localhost:8081/api/speech',
    useLocalWhisper: true // 设置为true使用本地Whisper模型，false使用Ollama
};

// Ollama大模型配置
const ollamaConfig = {
    //modelName: 'qwen2.5:0.5b' // 使用小模型，响应快
    modelName: 'qwen3:4b' // 使用的大模型名称
};

// 全局变量存储语音相关对象
let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;
let audioContext = null;
let audioSource = null;
let audioFile = null;
let audioPlaying = false;

/**
 * 初始化语音控制功能
 */
function initVoiceControl() {
    // 获取DOM元素
    const voiceRecognitionBtn = document.getElementById('voice-recognition-btn');
    const voiceStatus = document.getElementById('voice-status');
    
    // 注意：语音控制面板的显示/隐藏已由app.js中的initVoiceControlDropdown()函数统一处理
    // 这里不再重复绑定按钮事件，避免事件监听器冲突
    
    // 语音识别按钮点击事件（一键完成录音、识别、语义理解）
    if (voiceRecognitionBtn) {
        voiceRecognitionBtn.addEventListener('click', handleVoiceRecognition);
    }
    
    // 检查浏览器兼容性
    checkBrowserCompatibility();
    
    // 初始化状态显示
    if (voiceStatus) {
        updateVoiceStatus('准备就绪');
    }
    
    console.log('语音控制功能初始化完成');
}

/**
 * 处理语音识别按钮点击事件（一键完成全流程）
 */
async function handleVoiceRecognition() {
    const voiceRecognitionBtn = document.getElementById('voice-recognition-btn');
    
    console.log('🎤 语音识别按钮被点击，当前录音状态:', isRecording);
    
    if (!isRecording) {
        // 开始录音
        const icon = voiceRecognitionBtn.querySelector('.voice-icon');
        const textSpan = voiceRecognitionBtn.querySelectorAll('span')[1];
        if (icon) icon.textContent = '🛑';
        if (textSpan) textSpan.textContent = '停止录音';
        console.log('准备开始录音...');
        await startRecording();
    } else {
        // 停止录音并进行识别
        const icon = voiceRecognitionBtn.querySelector('.voice-icon');
        const textSpan = voiceRecognitionBtn.querySelectorAll('span')[1];
        if (icon) icon.textContent = '🎤';
        if (textSpan) textSpan.textContent = '开始语音识别';
        console.log('准备停止录音...');
        stopRecording();
    }
}

/**
 * 格式化文件大小显示
 */
function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * 检查浏览器兼容性
 */
function checkBrowserCompatibility() {
    const hasGetUserMedia = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    const voiceRecognitionBtn = document.getElementById('voice-recognition-btn');
    
    if (!hasGetUserMedia) {
        updateVoiceStatus('您的浏览器不支持语音录制功能');
        if (voiceRecognitionBtn) {
            voiceRecognitionBtn.disabled = true;
        }
    }
    
    // 检查Web Audio API支持
    if (!window.AudioContext && !window.webkitAudioContext) {
        updateVoiceStatus('您的浏览器不支持音频功能');
        if (voiceRecognitionBtn) {
            voiceRecognitionBtn.disabled = true;
        }
    }
}

/**
 * 开始录音
 */
async function startRecording() {
    try {
        // 请求用户媒体权限
        const stream = await navigator.mediaDevices.getUserMedia({ 
            audio: {
                echoCancellation: true,  // 启用回声消除
                noiseSuppression: true,  // 启用噪音抑制
                autoGainControl: true    // 启用自动增益控制
            }
        });
        
        // 尝试选择最佳的录音格式
        let selectedType = '';
        
        // 检查浏览器支持的格式，按优先顺序排列
        const supportedMimeTypes = [
            'audio/wav',          // WAV格式（最好的兼容性）
            'audio/ogg',          // OGG格式
            'audio/flac',         // FLAC格式
            'audio/mpeg',         // MP3格式
            'audio/webm;codecs=pcm',  // WebM容器中的PCM
            'audio/webm'          // 默认回退到webm格式
        ];
        
        // 找到浏览器支持的最佳格式
        for (const mimeType of supportedMimeTypes) {
            if (MediaRecorder.isTypeSupported(mimeType)) {
                selectedType = mimeType;
                break;
            }
        }
        
        // 如果没有找到合适的格式，使用浏览器默认格式
        if (!selectedType) {
            selectedType = 'audio/webm'; // 回退到webm格式
            console.warn('无法找到理想的录音格式，将使用浏览器默认格式');
        }
        
        console.log('选择的录音格式:', selectedType);
        
        // 创建MediaRecorder实例，指定MIME类型和时间片
        mediaRecorder = new MediaRecorder(stream, {
            mimeType: selectedType,
            audioBitsPerSecond: 128000,  // 设置音频比特率为128kbps以获得更好的音质
            videoBitsPerSecond: 0        // 禁用视频
        });
        audioChunks = [];
        
        // 监听数据可用事件
        mediaRecorder.addEventListener('dataavailable', event => {
            audioChunks.push(event.data);
            console.log('收到音频数据块，大小:', event.data.size, 'bytes');
        });
        
        // 监听停止事件
        mediaRecorder.addEventListener('stop', handleRecordingStop);
        
        // 监听错误事件
        mediaRecorder.addEventListener('error', handleRecordingError);
        
        // 开始录音，设置时间片为100ms，确保实时捕获音频数据
        mediaRecorder.start(100);
        isRecording = true;
        
        // 更新UI状态
        updateVoiceUI(true);
        updateVoiceStatus('正在录音... 请说话');
        
    } catch (error) {
        console.error('开始录音失败:', error);
        updateVoiceStatus('无法访问麦克风，请检查权限设置');
        showError('无法访问麦克风，请检查浏览器权限设置。');
    }
}

/**
 * 停止录音
 */
function stopRecording() {
    if (mediaRecorder && isRecording) {
        mediaRecorder.stop();
        isRecording = false;
        
        // 停止所有音轨
        const stream = mediaRecorder.stream;
        stream.getTracks().forEach(track => track.stop());
        
        // 更新UI状态
        updateVoiceUI(false);
        updateVoiceStatus('录音已停止');
    }
}

/**
 * 处理录音停止事件
 */
async function handleRecordingStop() {
    if (audioChunks.length > 0) {
        // 使用MediaRecorder的实际MIME类型
        const mimeType = mediaRecorder.mimeType;
        let audioBlob = new Blob(audioChunks, { type: mimeType });
        console.log('录音完成，数据块数量:', audioChunks.length, '总大小:', audioBlob.size, 'bytes');
        console.log('录音MIME类型:', mimeType);
        
        // 更新UI状态
        updateVoiceUI(false);
        
        // 如果原始格式不是WAV，尝试转换为WAV格式
        let fileExtension = getFileExtensionFromMimeType(mimeType);
        if (!mimeType.includes('wav')) {
            try {
                audioBlob = await convertToWav(audioBlob);
                fileExtension = 'wav';
                console.log('已成功将音频转换为WAV格式');
            } catch (conversionError) {
                console.warn('无法转换为WAV格式，将使用原始格式:', conversionError);
            }
        }
        
        // 创建临时File对象用于识别（不保存到本地）
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const fileName = `recording-${timestamp}.${fileExtension}`;
        const audioFile = new File([audioBlob], fileName, { type: audioBlob.type });
        
        // 🔥 自动保存录音文件到本地（已注释，不再保存文件）
        // updateVoiceStatus('录音完成，正在保存文件...');
        // try {
        //     // 创建下载链接
        //     const url = URL.createObjectURL(audioBlob);
        //     const a = document.createElement('a');
        //     a.href = url;
        //     a.download = fileName;
        //     
        //     // 触发下载
        //     document.body.appendChild(a);
        //     a.click();
        //     
        //     // 清理
        //     setTimeout(() => {
        //         document.body.removeChild(a);
        //         URL.revokeObjectURL(url);
        //     }, 100);
        //     
        //     console.log('录音已保存:', fileName, '大小:', audioBlob.size, 'bytes');
        //     updateVoiceStatus(`录音已保存为 ${fileName}`);
        // } catch (saveError) {
        //     console.error('保存录音文件失败:', saveError);
        //     updateVoiceStatus('保存录音文件失败');
        // }
        
        // 直接进行语音识别，不保存文件
        updateVoiceStatus('正在识别...');
        try {
            await recognizeAudioFile(audioFile);
        } catch (error) {
            console.error('识别录音时出错:', error);
            updateVoiceStatus('语音识别失败');
        }
    } else {
        console.warn('没有接收到录音数据');
        updateVoiceStatus('未接收到录音数据，请重试');
    }
}

/**
 * 获取适合给定MIME类型的文件扩展名
 */
function getFileExtensionFromMimeType(mimeType) {
    // 优先使用WAV格式扩展名，因为后端处理最佳
    if (mimeType.includes('wav')) {
        return 'wav';
    } else if (mimeType.includes('pcm')) {
        return 'pcm';
    } else if (mimeType.includes('ogg')) {
        return 'ogg';
    } else if (mimeType.includes('mp3') || mimeType.includes('mpeg')) {
        return 'mp3';
    } else if (mimeType.includes('flac')) {
        return 'flac';
    } else if (mimeType.includes('aac')) {
        return 'aac';
    } else {
        // 默认回退到webm，但会尝试转换为wav格式
        return 'webm';
    }
}

/**
 * 创建AudioContext实例
 */
function getAudioContext() {
    if (!audioContext) {
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    return audioContext;
}

/**
 * 使用Web Audio API将录制的音频转换为WAV格式
 */
async function convertToWav(audioBlob) {
    try {
        console.log('开始将音频转换为WAV格式...');
        
        // 读取音频数据
        const audioData = await readFileAsArrayBuffer(audioBlob);
        
        // 解码音频数据
        const context = getAudioContext();
        const audioBuffer = await context.decodeAudioData(audioData);
        
        // 获取PCM数据
        const channelData = audioBuffer.getChannelData(0); // 取第一个声道
        
        // 创建WAV文件
        const wavBuffer = encodeWAV(channelData, audioBuffer.sampleRate);
        const wavBlob = new Blob([wavBuffer], { type: 'audio/wav' });
        
        console.log('音频转换为WAV格式成功');
        return wavBlob;
    } catch (error) {
        console.error('音频转换为WAV格式失败:', error);
        throw error;
    }
}

/**
 * 将PCM数据编码为WAV格式
 */
function encodeWAV(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    
    // WAV文件头
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM格式
    view.setUint16(22, 1, true); // 单声道
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // 字节率
    view.setUint16(32, 2, true); // 块对齐
    view.setUint16(34, 16, true); // 位深度
    writeString(view, 36, 'data');
    view.setUint32(40, samples.length * 2, true);
    
    // 写入PCM数据
    floatTo16BitPCM(view, 44, samples);
    
    return buffer;
}

/**
 * 写入字符串到DataView
 */
function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

/**
 * 将浮点PCM数据转换为16位整数PCM数据
 */
function floatTo16BitPCM(view, offset, input) {
    for (let i = 0; i < input.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, input[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
}

/**
 * 保存录音文件
 */
async function saveRecording() {
    if (audioChunks.length === 0) {
        updateVoiceStatus('没有可保存的录音数据');
        return;
    }
    
    try {
        // 使用MediaRecorder的实际MIME类型
        const originalMimeType = mediaRecorder.mimeType;
        
        // 创建Blob时使用MediaRecorder的原始MIME类型
        let audioBlob = new Blob(audioChunks, { type: originalMimeType });
        
        console.log('原始录音MIME类型:', originalMimeType);
        console.log('录音数据块数量:', audioChunks.length);
        
        // 如果原始格式不是WAV，尝试转换为WAV格式（因为后端处理WAV最好）
        let finalMimeType = originalMimeType;
        let fileExtension = getFileExtensionFromMimeType(originalMimeType);
        
        // 优先保存为WAV格式
        if (!originalMimeType.includes('wav')) {
            try {
                audioBlob = await convertToWav(audioBlob);
                finalMimeType = 'audio/wav';
                fileExtension = 'wav';
                console.log('已成功将音频转换为WAV格式');
            } catch (conversionError) {
                console.warn('无法转换为WAV格式，将使用原始格式:', conversionError);
                // 如果转换失败，继续使用原始格式
            }
        }
        
        // 生成文件名（使用当前时间戳避免重名）
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const fileName = `recording-${timestamp}.${fileExtension}`;
        
        // 创建下载链接
        const url = URL.createObjectURL(audioBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        
        // 触发下载
        document.body.appendChild(a);
        a.click();
        
        // 清理
        setTimeout(() => {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 100);
        
        updateVoiceStatus(`录音已保存为 ${fileName}`);
        console.log('录音已保存:', fileName, '大小:', audioBlob.size, 'bytes');
        console.log('最终录音MIME类型:', finalMimeType);
        
        // 显示提示信息，告知用户此格式最适合语音识别
        if (fileExtension === 'wav') {
            updateVoiceStatus(`录音已保存为 ${fileName} (最适合语音识别的格式)`);
        }
        
    } catch (error) {
        console.error('保存录音失败:', error);
        updateVoiceStatus('保存录音失败');
        showError('无法保存录音文件，请重试。');
    }
}

/**
 * 处理录音错误事件
 */
function handleRecordingError(event) {
    console.error('录音错误:', event.error);
    updateVoiceStatus('录音发生错误: ' + event.error.name);
    updateVoiceUI(false);
    isRecording = false;
}

/**
 * 测试Ollama服务连接状态并显示结果
 * 为UI测试按钮提供可视化结果，同时返回连接状态用于内部调用
 */
async function testOllamaConnection(isInternalCall = false) {
    // 仅在非内部调用时更新UI
    const finalResultElement = !isInternalCall ? document.getElementById('voice-input-text') : null;
    
    // 初始化结果对象，用于内部调用时返回
    const result = {
        success: false,
        message: '',
        models: []
    };
    
    try {
        // 设置状态提示
        updateVoiceStatus('正在测试Ollama连接...');
        
        // 显示测试信息
        if (finalResultElement) {
            // 清空之前的结果
            finalResultElement.value = '';
            finalResultElement.value = `正在测试连接到Ollama服务...\n` +
                                      `代理地址: http://localhost:3000/api/ollama\n` +
                                      `目标模型: ${ollamaConfig.modelName}\n\n`;
        }
        
        // 检查Ollama服务状态
        if (finalResultElement) {
            finalResultElement.value += `1. 检查Ollama服务是否在线...`;
        }
        
        // 发送请求检查服务状态 - 通过代理服务器
        const response = await fetch(`http://localhost:3000/api/ollama/tags`);
        
        if (!response.ok) {
            throw new Error(`服务响应错误: ${response.status}`);
        }
        
        const tagsData = await response.json();
        
        if (finalResultElement) {
            finalResultElement.value += `✓ 在线\n`;
            
            // 显示已加载的模型
            finalResultElement.value += `\n已加载的模型：\n`;
            if (tagsData.models && tagsData.models.length > 0) {
                tagsData.models.forEach(model => {
                    finalResultElement.value += `- ${model.name}\n`;
                });
            } else {
                finalResultElement.value += `- 未加载任何模型\n`;
            }
            
            // 检查目标模型是否可用
            finalResultElement.value += `\n2. 检查${ollamaConfig.modelName}模型是否可用...`;
        }
        
        // 检查目标模型是否可用
        const hasTargetModel = tagsData.models && tagsData.models.some(model => 
            model.name.includes(ollamaConfig.modelName)
        );
        
        if (hasTargetModel) {
            result.success = true;
            result.message = 'Ollama服务连接成功，目标模型可用';
            result.models = tagsData.models;
            
            if (finalResultElement) {
                finalResultElement.value += `✓ 可用\n`;
                finalResultElement.value += `\n✅ 连接测试成功!\n`;
                finalResultElement.value += `Ollama服务正常运行，且${ollamaConfig.modelName}模型已加载。\n`;
                finalResultElement.value += `您可以选择音频文件并点击播放按钮进行语音识别。`;
            }
            
            updateVoiceStatus('Ollama连接测试成功');
        } else {
            throw new Error(`未找到${ollamaConfig.modelName}模型`);
        }
        
    } catch (error) {
        result.success = false;
        result.message = error.message;
        
        if (finalResultElement) {
            if (error.message.includes('ECONNREFUSED') || error.message.includes('Failed to fetch')) {
                finalResultElement.value += `✗ 失败\n\n`;
                finalResultElement.value += `❌ 连接测试失败!\n`;
                finalResultElement.value += `Ollama服务可能未启动或端口错误。\n\n`;
                finalResultElement.value += `可能的解决方案：\n`;
                finalResultElement.value += `1. 确认Ollama服务已启动\n`;
                finalResultElement.value += `2. 检查端口是否为11434\n`;
                finalResultElement.value += `3. 确认防火墙未阻止连接\n`;
            } else {
                finalResultElement.value += `✗ 失败\n\n`;
                finalResultElement.value += `❌ 连接测试失败!\n`;
                finalResultElement.value += `错误信息: ${error.message}\n\n`;
                
                // 提示用户下载模型
                if (error.message.includes('未找到')) {
                    finalResultElement.value += `请使用命令下载模型：\n`;
                    finalResultElement.value += `ollama pull ${ollamaConfig.modelName}`;
                }
            }
        }
        
        updateVoiceStatus('Ollama连接测试失败');
        console.error('Ollama连接测试失败:', error);
    }
    
    // 返回结果对象，用于内部调用
    return result;
}

/**
 * 识别音频文件内容
 * @param {File} file - 可选的音频文件对象，如果未提供则使用全局audioFile
 */
async function recognizeAudioFile(file) {
    // 获取DOM元素
    const finalResultElement = document.getElementById('voice-input-text');
    
    // 清空之前的结果
    finalResultElement.value = '';
    
    try {
        // 设置状态提示
        updateVoiceStatus('正在识别音频内容...');
        
        // 使用传入的文件或全局文件
        const targetFile = file || audioFile;
        
        // 检查是否有音频文件
        if (!targetFile) {
            finalResultElement.value = '未选择音频文件';
            updateVoiceStatus('未选择音频文件');
            return;
        }
        
        // 读取音频文件为ArrayBuffer
        const audioData = await readFileAsArrayBuffer(targetFile);
        
        // 转换为Base64编码，以便通过JSON发送
        const base64Audio = arrayBufferToBase64(audioData);
        
        // 构建请求数据
        const requestData = {
            audio: base64Audio
        };
        
        // 发送请求到语音识别服务
        const apiUrl = `${speechRecognitionConfig.apiBaseUrl}/recognize`;
        console.log(`发送识别请求到: ${apiUrl}`);
        console.log(`请求数据大小: ${Math.round((JSON.stringify(requestData).length) / 1024)} KB`);
        
        updateVoiceStatus(`正在发送音频到识别服务... (文件大小: ${Math.round(targetFile.size / 1024)} KB)`);
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(requestData)
        });
        
        if (!response.ok) {
            // 添加更多调试信息
            const errorText = await response.text();
            console.error(`API请求失败: ${response.status} ${response.statusText}`);
            console.error(`错误详情: ${errorText}`);
            throw new Error(`API请求失败: ${response.status} ${response.statusText}\n错误详情: ${errorText}`);
        }
        
        const responseData = await response.json();
        
        // 添加详细的调试日志
        console.log('服务器完整响应:', JSON.stringify(responseData));
        console.log('响应字段检查 - success:', responseData.success, '; text字段:', responseData.text, '; result字段:', responseData.result);
        
        // 提取识别结果 - 严格按照服务器返回格式，只使用text字段
        let recognitionResult = '';
        if (responseData.success === true) {
            // 只使用服务器返回的text字段，确保前后端数据格式一致
            recognitionResult = responseData.text || '识别完成但无结果';
            updateVoiceStatus('音频识别完成');
            
            // 添加详细调试信息
            console.log('识别结果:', recognitionResult);
            console.log('识别结果长度:', recognitionResult.length);
            console.log('识别结果类型:', typeof recognitionResult);
            
            // 更细致的异常内容检测
            const suspiciousPatterns = ['字幕', 'by', '索兰娅', 'subtitles', 'Sorana'];
            let containsSuspiciousContent = false;
            
            for (const pattern of suspiciousPatterns) {
                if (recognitionResult.includes(pattern)) {
                    console.warn(`检测到可疑内容模式: "${pattern}"`);
                    containsSuspiciousContent = true;
                }
            }
            
            if (containsSuspiciousContent) {
                console.warn('原始识别结果:', recognitionResult);
                recognitionResult = '识别结果可能包含异常内容，请尝试其他音频文件';
            }
        } else {
            recognitionResult = responseData.error || '未能识别出有效内容';
            updateVoiceStatus('音频识别失败');
            console.log('识别错误:', recognitionResult);
        }
        
        // 显示识别结果
        finalResultElement.value = recognitionResult;
        
        updateVoiceStatus('音频识别完成，正在发送到大模型...');
        
        // 将识别结果发送到大模型
        if (recognitionResult && !recognitionResult.startsWith('❌')) {
            await sendToLLM(recognitionResult);
        }
        
        updateVoiceStatus('处理完成');
        
    } catch (error) {
        console.error('音频识别过程中发生错误:', error);
        
        // 显示错误信息，包含具体错误原因
        finalResultElement.value = `❌ 识别过程中发生错误：\n${error.message || '未知错误'}\n\n请检查：\n1. 服务器是否正在运行\n2. 音频文件格式是否受支持\n3. 网络连接是否正常`;
        
        updateVoiceStatus('音频识别失败');
    }
}

/**
 * 将File对象读取为ArrayBuffer
 */
function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
        const fileReader = new FileReader();
        fileReader.onload = (event) => resolve(event.target.result);
        fileReader.onerror = (error) => reject(new Error('读取文件失败'));
        fileReader.readAsArrayBuffer(file);
    });
}

/**
 * 将ArrayBuffer转换为Base64编码字符串
 */
function arrayBufferToBase64(buffer) {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    
    return btoa(binary);
}

/**
 * 根据音频文件特性生成识别结果
 */
function generateRecognitionResultBasedOnFile(file) {
    // 注意：这是一个模拟实现
    // 在实际应用中，应该将音频文件发送到服务器，由服务器调用专业的语音识别API处理
    
    // 简单示例：根据文件名和大小生成不同的识别结果
    const fileName = file.name.toLowerCase();
    const fileSize = file.size;
    
    if (fileName.includes('test') || fileName.includes('测试')) {
        return '这是一段测试音频，用于演示语音识别功能。';
    } else if (fileName.includes('ship') || fileName.includes('船舶')) {
        return '船舶正在航行，目前位置正常。请注意航行安全。';
    } else if (fileName.includes('alarm') || fileName.includes('警报')) {
        return '警报响起，请注意查看相关设备状态。';
    } else if (fileSize < 1024 * 100) { // 小于100KB的文件
        return '这是一段较短的音频内容。';
    } else if (fileSize < 1024 * 500) { // 小于500KB的文件
        return '这是一段中等长度的音频内容，包含一些重要信息。';
    } else {
        return '这是一段较长的音频内容，建议查看详细记录。';
    }
}





/**
 * 更新语音UI状态
 */
function updateVoiceUI(isRecordingNow) {
    const voiceRecognitionBtn = document.getElementById('voice-recognition-btn');
    
    if (voiceRecognitionBtn) {
        if (isRecordingNow) {
            voiceRecognitionBtn.classList.add('listening');
        } else {
            voiceRecognitionBtn.classList.remove('listening');
        }
    }
}

/**
 * 更新语音状态显示
 */
function updateVoiceStatus(message) {
    const voiceStatus = document.getElementById('voice-status');
    voiceStatus.textContent = message;
}

/**
 * 显示错误信息
 */
function showError(message) {
    // 创建错误提示元素
    const errorToast = document.createElement('div');
    errorToast.className = 'voice-error-toast';
    errorToast.textContent = message;
    
    // 设置样式
    errorToast.style.position = 'fixed';
    errorToast.style.bottom = '20px';
    errorToast.style.left = '50%';
    errorToast.style.transform = 'translateX(-50%)';
    errorToast.style.background = 'rgba(220, 53, 69, 0.9)';
    errorToast.style.color = 'white';
    errorToast.style.padding = '10px 20px';
    errorToast.style.borderRadius = '6px';
    errorToast.style.boxShadow = '0 4px 12px rgba(0,0,0,0.3)';
    errorToast.style.zIndex = '9999';
    errorToast.style.fontSize = '14px';
    errorToast.style.transition = 'opacity 0.3s ease';
    
    // 添加到页面
    document.body.appendChild(errorToast);
    
    // 3秒后自动移除
    setTimeout(() => {
        errorToast.style.opacity = '0';
        setTimeout(() => {
            document.body.removeChild(errorToast);
        }, 300);
    }, 3000);
}

/**
 * 播放音频文件
 */
function playAudioFile() {
    if (!audioFile) {
        updateVoiceStatus('未选择音频文件');
        return;
    }
    
    try {
        // 创建或获取AudioContext
        if (!audioContext) {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
        
        // 如果当前有音频源，停止它
        stopAudioPlayback();
        
        // 读取音频文件
        const fileReader = new FileReader();
        
        fileReader.onload = function(event) {
            const audioData = event.target.result;
            
            // 解码音频数据
            audioContext.decodeAudioData(audioData)
                .then(function(buffer) {
                    // 创建音频源
                    audioSource = audioContext.createBufferSource();
                    audioSource.buffer = buffer;
                    
                    // 连接到音频输出
                    audioSource.connect(audioContext.destination);
                    
                    // 设置音频播放结束事件
                    audioSource.onended = function() {
                        audioPlaying = false;
                        document.getElementById('audio-play-btn').disabled = false;
                        updateVoiceStatus('音频播放完成');
                    };
                    
                    // 开始播放
                    audioSource.start();
                    audioPlaying = true;
                    
                    // 更新UI状态
                    document.getElementById('audio-play-btn').disabled = true;
                    updateVoiceStatus(`正在播放: ${audioFile.name}`);
                    
                    // 开始音频识别（并行执行）
                    updateVoiceStatus('正在识别音频内容...');
                    recognizeAudioFile(audioFile).then(() => {
                        // 识别完成后的处理在recognizeAudioFile函数内部
                    }).catch(error => {
                        console.error('音频识别过程中发生错误:', error);
                        updateVoiceStatus('音频识别过程中发生错误');
                        showError('音频识别失败: ' + (error.message || '未知错误'));
                    });
                })
                .catch(function(error) {
                    console.error('解码音频文件失败:', error);
                    updateVoiceStatus('无法解码音频文件');
                    showError('无法解码音频文件，请尝试其他文件。');
                });
        };
        
        fileReader.onerror = function() {
            console.error('读取音频文件失败');
            updateVoiceStatus('读取音频文件失败');
            showError('读取音频文件失败，请尝试其他文件。');
        };
        
        // 以ArrayBuffer格式读取文件
        fileReader.readAsArrayBuffer(audioFile);
        
    } catch (error) {
        console.error('播放音频文件失败:', error);
        updateVoiceStatus('播放音频文件失败');
        showError('播放音频文件失败，您的浏览器可能不支持此功能。');
    }
}

/**
 * 停止音频播放
 */
function stopAudioPlayback() {
    // 停止音频播放
    if (audioSource) {
        try {
            audioSource.stop();
        } catch (error) {
            // 忽略已停止的音频源错误
        }
        audioSource = null;
    }
    
    if (audioContext && audioContext.state !== 'closed') {
        // 恢复音频上下文（如果已暂停）
        if (audioContext.state === 'suspended') {
            audioContext.resume();
        }
    }
    
    audioPlaying = false;
}

/**
 * 窗口加载完成后初始化语音控制
 */
window.addEventListener('load', function() {
    // 等待其他脚本加载完成后再初始化语音控制
    setTimeout(initVoiceControl, 1000);
});

/**
 * 窗口关闭前清理资源
 */
window.addEventListener('beforeunload', function() {
    // 停止录音
    if (isRecording) {
        stopRecording();
    }
    
    // 停止音频播放
    stopAudioPlayback();
    
    // 清除定时器
    if (window.voiceInterimInterval) {
        clearInterval(window.voiceInterimInterval);
    }
});

/**
 * 将文本发送到大模型并获取回答
 */
async function sendToLLM(text) {
    const llmResponseElement = document.getElementById('llm-response-text');
    
    // 清空之前的回答
    llmResponseElement.value = '正在等待大模型回答...';
    
    try {
        // 构建请求数据，使用固定的提示词格式让大模型确认命令
        const prompt = `已解析命令，正在实现：正在${text}`;
        
        const requestData = {
            model: ollamaConfig.modelName,
            prompt: prompt,
            stream: false
        };
        
        // 发送请求到大模型服务
        updateVoiceStatus(`正在发送文本到大模型${ollamaConfig.modelName}...`);
        
        // 使用代理服务器解决CORS问题
        const apiUrl = 'http://localhost:5000/api/ollama/generate';
        console.log(`发送请求到代理服务器: ${apiUrl}`);
        console.log(`使用模型: ${ollamaConfig.modelName}`);
        console.log(`语音识别结果: ${text}`);
        console.log(`发送的完整提示词: ${prompt}`);
        
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(requestData)
        });
        
        if (!response.ok) {
            const errorText = await response.text();
            console.error(`大模型请求失败: ${response.status} ${response.statusText}`);
            console.error(`错误详情: ${errorText}`);
            throw new Error(`大模型请求失败: ${response.status} ${response.statusText}`);
        }
        
        const responseData = await response.json();
        
        // 提取大模型回答
        let llmResponse = '';
        if (responseData.response) {
            llmResponse = responseData.response;
            updateVoiceStatus('大模型回答获取成功');
        } else {
            llmResponse = '大模型未能生成有效回答';
            updateVoiceStatus('大模型回答失败');
        }
        
        // 显示大模型回答
        llmResponseElement.value = llmResponse;
        
    } catch (error) {
        console.error('获取大模型回答时发生错误:', error);
        llmResponseElement.value = `❌ 获取大模型回答时发生错误：
${error.message || '未知错误'}

请检查：
1. Ollama服务是否正在运行（默认端口11434）
2. 模型${ollamaConfig.modelName}是否已下载
3. 代理服务器是否已启动（运行 ollama_proxy.py）

启动代理服务器命令：
python ollama_proxy.py --port 5000`;
        
        updateVoiceStatus('获取大模型回答失败');
    }
}

/**
 * 测试语音识别服务连接状态并显示结果
 */
async function testSpeechRecognitionConnection() {
    const finalResultElement = document.getElementById('voice-input-text');
    
    try {
        // 设置状态提示
        updateVoiceStatus('正在测试语音识别服务连接...');
        
        // 显示测试信息
        if (finalResultElement) {
            // 清空之前的结果
            finalResultElement.value = '';
            finalResultElement.value = `正在测试连接到语音识别服务...\n` +
                                      `服务地址: ${speechRecognitionConfig.apiBaseUrl}\n` +
                                      `使用模型: Whisper (中文支持)\n\n`;
        }
        
        // 检查语音识别服务状态
        if (finalResultElement) {
            finalResultElement.value += `1. 检查服务是否在线...`;
        }
        
        // 发送请求到专用测试端点
        const response = await fetch(`${speechRecognitionConfig.apiBaseUrl}/test`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({})
        });
        
        if (response.ok) {
            const responseData = await response.json();
            if (finalResultElement) {
                finalResultElement.value += `✓ 在线\n\n`;
                finalResultElement.value += `✅ 连接测试成功！\n`;
                finalResultElement.value += `语音识别服务正常运行。\n\n`;
                finalResultElement.value += `提示：\n`;
                finalResultElement.value += `- 首次使用Whisper模型可能需要下载模型文件\n`;
                finalResultElement.value += `- 请确保选择有效的音频文件进行识别\n`;
                finalResultElement.value += `- 服务使用Python的SpeechRecognition库和Whisper模型`;
            }
            updateVoiceStatus('语音识别服务连接测试成功');
        } else {
            throw new Error(`服务响应错误: ${response.status}`);
        }
        
    } catch (error) {
        if (finalResultElement) {
            finalResultElement.value += `✗ 失败\n\n`;
            finalResultElement.value += `❌ 连接测试失败!\n`;
            finalResultElement.value += `错误信息: ${error.message}\n\n`;
            finalResultElement.value += `请检查：\n`;
            finalResultElement.value += `1. 是否已启动Python语音识别服务\n`;
            finalResultElement.value += `2. 端口 ${speechRecognitionConfig.apiBaseUrl.split(':').pop()} 是否被占用\n`;
            finalResultElement.value += `3. Python环境中是否安装了必要的依赖\n\n`;
            finalResultElement.value += `启动服务命令：\n`;
            finalResultElement.value += `python chinese_speech_recognition.py`;
        }
        
        updateVoiceStatus('语音识别服务连接测试失败');
        console.error('语音识别服务连接测试失败:', error);
    }
}