/**
 * 语音控制初始化辅助脚本
 * 确保语音功能在不同浏览器环境下都能正常工作
 */

// 检查是否在浏览器环境中运行
function isBrowserEnvironment() {
    return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/**
 * 安全初始化语音控制
 */
function safeInitVoiceControl() {
    if (!isBrowserEnvironment()) {
        console.warn('语音控制功能需要在浏览器环境中运行');
        return;
    }
    
    try {
        // 检查浏览器对语音API的支持
        checkVoiceAPISupport();
        
        // 为voice.js提供全局辅助函数
        window.voiceUtils = {
            showVoiceNotification,
            checkMicrophonePermission,
            forceShowVoicePanel
        };
        
        console.log('语音控制初始化辅助脚本加载完成');
        
    } catch (error) {
        console.error('语音控制初始化辅助脚本错误:', error);
    }
}

/**
 * 检查浏览器对语音API的支持情况
 */
function checkVoiceAPISupport() {
    const results = {
        getUserMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
        speechSynthesis: 'speechSynthesis' in window,
        mediaRecorder: 'MediaRecorder' in window
    };
    
    console.log('浏览器语音API支持情况:', results);
    
    // 存储支持信息，供其他脚本使用
    window.voiceAPISupport = results;
    
    // 如果支持不完整，显示提示
    if (!results.getUserMedia || !results.mediaRecorder) {
        console.warn('您的浏览器不完全支持语音录制功能');
    }
    
    if (!results.speechSynthesis) {
        console.warn('您的浏览器不完全支持语音朗读功能');
    }
}

/**
 * 显示语音相关通知
 */
function showVoiceNotification(message, type = 'info') {
    if (!isBrowserEnvironment()) return;
    
    // 检查是否已存在通知元素
    let notificationElement = document.getElementById('voice-notification');
    
    if (!notificationElement) {
        // 创建通知元素
        notificationElement = document.createElement('div');
        notificationElement.id = 'voice-notification';
        notificationElement.style.position = 'fixed';
        notificationElement.style.top = '20px';
        notificationElement.style.right = '20px';
        notificationElement.style.padding = '12px 20px';
        notificationElement.style.borderRadius = '6px';
        notificationElement.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
        notificationElement.style.zIndex = '9999';
        notificationElement.style.fontSize = '14px';
        notificationElement.style.fontWeight = '500';
        notificationElement.style.transition = 'all 0.3s ease';
        document.body.appendChild(notificationElement);
    }
    
    // 设置通知类型样式
    if (type === 'success') {
        notificationElement.style.backgroundColor = 'rgba(40, 167, 69, 0.9)';
        notificationElement.style.color = 'white';
    } else if (type === 'error') {
        notificationElement.style.backgroundColor = 'rgba(220, 53, 69, 0.9)';
        notificationElement.style.color = 'white';
    } else if (type === 'warning') {
        notificationElement.style.backgroundColor = 'rgba(255, 193, 7, 0.9)';
        notificationElement.style.color = 'white';
    } else {
        notificationElement.style.backgroundColor = 'rgba(26, 75, 120, 0.9)';
        notificationElement.style.color = 'white';
    }
    
    // 设置通知内容并显示
    notificationElement.textContent = message;
    notificationElement.style.opacity = '0';
    
    // 触发重排
    void notificationElement.offsetWidth;
    
    // 显示通知
    notificationElement.style.opacity = '1';
    
    // 3秒后自动隐藏
    setTimeout(() => {
        notificationElement.style.opacity = '0';
        setTimeout(() => {
            if (notificationElement.parentNode) {
                notificationElement.parentNode.removeChild(notificationElement);
            }
        }, 300);
    }, 3000);
}

/**
 * 检查并请求麦克风权限
 */
async function checkMicrophonePermission() {
    if (!isBrowserEnvironment() || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return false;
    }
    
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        
        // 立即停止流，我们只是检查权限
        stream.getTracks().forEach(track => track.stop());
        
        return true;
    } catch (error) {
        console.error('麦克风权限检查失败:', error);
        
        // 显示友好的错误提示
        let errorMessage = '无法访问麦克风';
        
        if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
            errorMessage = '麦克风权限已被拒绝，请在浏览器设置中启用';
        } else if (error.name === 'NotFoundError') {
            errorMessage = '未检测到麦克风设备';
        } else if (error.name === 'NotReadableError') {
            errorMessage = '麦克风正被其他程序占用';
        }
        
        showVoiceNotification(errorMessage, 'error');
        return false;
    }
}

/**
 * 强制显示语音控制面板
 */
function forceShowVoicePanel() {
    if (!isBrowserEnvironment()) return;
    
    const voiceControlToggle = document.getElementById('voice-control-toggle');
    const voiceControlPanel = document.getElementById('voice-control-panel');
    
    if (voiceControlToggle && voiceControlPanel) {
        // 使用classList控制显示，与app.js保持一致
        voiceControlToggle.classList.add('active');
        voiceControlPanel.classList.add('active');
    }
    
    // 显示提示
    showVoiceNotification('语音控制面板已显示', 'success');
}

/**
 * 页面加载时初始化
 */
if (isBrowserEnvironment()) {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', safeInitVoiceControl);
    } else {
        // 页面已经加载完成，直接初始化
        safeInitVoiceControl();
    }
} else {
    // 在Node.js环境中运行时的处理
    console.log('语音控制初始化辅助脚本在非浏览器环境中运行');
}