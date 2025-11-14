#!/usr/bin/env python3
"""
Ollama API代理服务器
用于解决前端访问Ollama API时的CORS跨域问题
"""

import argparse
from flask import Flask, request, jsonify
from flask_cors import CORS  # 添加Flask-CORS扩展
import requests
import logging
import subprocess
import time
import platform
import os

app = Flask(__name__)
# 为整个应用启用CORS，处理所有预检请求
CORS(app, resources={r"/api/ollama/*": {
    "origins": "*",
    "methods": ["GET", "POST"],
    "allow_headers": ["Content-Type"]
}})

# 配置日志
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger('OllamaProxy')

# Ollama API的基础URL
OLLAMA_API_BASE = "http://localhost:11434/api"

@app.route('/api/ollama/generate', methods=['POST'])
def proxy_generate():
    """代理Ollama的generate API，添加CORS支持"""
    try:
        # 获取前端请求的数据
        data = request.get_json()
        model_name = data.get('model', 'unknown')
        logger.info(f"收到generate请求，模型: {model_name}")
        logger.info(f"请求数据: prompt长度={len(data.get('prompt', ''))}, stream={data.get('stream', False)}")
        
        # 检查Ollama服务是否可用
        if not check_ollama_running():
            logger.error("Ollama服务未运行")
            error_response = jsonify({"error": "Ollama服务未运行，请确保Ollama已启动"})
            error_response.headers.add('Access-Control-Allow-Origin', '*')
            return error_response, 503
        
        # 转发请求到Ollama API，设置超时时间（连接超时5秒，读取超时60秒）
        logger.info(f"正在转发请求到Ollama API: {OLLAMA_API_BASE}/generate")
        logger.info(f"⏳ 开始等待Ollama响应...")
        
        try:
            import time
            start_time = time.time()
            
            response = requests.post(
                f"{OLLAMA_API_BASE}/generate",
                json=data,
                headers={"Content-Type": "application/json"},
                timeout=(5, 180)  # (连接超时5秒, 读取超时180秒) - 给qwen3:8b足够时间
            )
            
            elapsed = time.time() - start_time
            logger.info(f"⏱️ Ollama响应耗时: {elapsed:.2f}秒")
            
            # 检查响应状态
            response.raise_for_status()
            
            # 解析响应
            response_data = response.json()
            logger.info(f"✅ 请求成功，响应长度: {len(str(response_data.get('response', '')))} 字符")
            
            # 创建响应对象，添加CORS头部
            proxy_response = jsonify(response_data)
            proxy_response.headers.add('Access-Control-Allow-Origin', '*')
            proxy_response.headers.add('Access-Control-Allow-Headers', 'Content-Type')
            proxy_response.headers.add('Access-Control-Allow-Methods', 'POST')
            
            return proxy_response
            
        except requests.exceptions.Timeout as e:
            logger.error(f"请求超时: {str(e)}")
            error_response = jsonify({"error": f"请求超时: Ollama响应时间过长（超过5分钟）"})
            error_response.headers.add('Access-Control-Allow-Origin', '*')
            return error_response, 504
        except requests.exceptions.ConnectionError as e:
            logger.error(f"连接错误: {str(e)}")
            error_response = jsonify({"error": f"无法连接到Ollama服务: {str(e)}"})
            error_response.headers.add('Access-Control-Allow-Origin', '*')
            return error_response, 503
        except requests.exceptions.HTTPError as e:
            logger.error(f"HTTP错误: {str(e)}, 状态码: {response.status_code}")
            error_response = jsonify({"error": f"Ollama API错误: {str(e)}"})
            error_response.headers.add('Access-Control-Allow-Origin', '*')
            return error_response, response.status_code
        
    except Exception as e:
        logger.error(f"请求处理失败: {str(e)}", exc_info=True)
        error_response = jsonify({"error": f"代理服务器错误: {str(e)}"})
        error_response.headers.add('Access-Control-Allow-Origin', '*')
        return error_response, 500

@app.route('/api/ollama/chat', methods=['POST'])
def proxy_chat():
    """代理Ollama的chat API，添加CORS支持"""
    try:
        data = request.get_json()
        model_name = data.get('model', 'unknown')
        logger.info(f"收到chat请求，模型: {model_name}")
        
        # 检查Ollama服务是否可用
        if not check_ollama_running():
            logger.error("Ollama服务未运行")
            error_response = jsonify({"error": "Ollama服务未运行，请确保Ollama已启动"})
            error_response.headers.add('Access-Control-Allow-Origin', '*')
            return error_response, 503
        
        # 转发请求到Ollama API，设置超时时间
        try:
            response = requests.post(
                f"{OLLAMA_API_BASE}/chat",
                json=data,
                headers={"Content-Type": "application/json"},
                timeout=(5, 300)  # (连接超时, 读取超时) 单位：秒
            )
            response.raise_for_status()
            
            proxy_response = jsonify(response.json())
            proxy_response.headers.add('Access-Control-Allow-Origin', '*')
            proxy_response.headers.add('Access-Control-Allow-Headers', 'Content-Type')
            proxy_response.headers.add('Access-Control-Allow-Methods', 'POST')
            
            logger.info(f"请求成功，状态码: {response.status_code}")
            return proxy_response
            
        except requests.exceptions.Timeout as e:
            logger.error(f"请求超时: {str(e)}")
            error_response = jsonify({"error": f"请求超时: Ollama响应时间过长"})
            error_response.headers.add('Access-Control-Allow-Origin', '*')
            return error_response, 504
        except requests.exceptions.ConnectionError as e:
            logger.error(f"连接错误: {str(e)}")
            error_response = jsonify({"error": f"无法连接到Ollama服务: {str(e)}"})
            error_response.headers.add('Access-Control-Allow-Origin', '*')
            return error_response, 503
        
    except Exception as e:
        logger.error(f"请求处理失败: {str(e)}", exc_info=True)
        error_response = jsonify({"error": f"代理服务器错误: {str(e)}"})
        error_response.headers.add('Access-Control-Allow-Origin', '*')
        return error_response, 500

@app.route('/api/ollama/models', methods=['GET'])
def proxy_models():
    """代理Ollama的models API，添加CORS支持"""
    try:
        logger.info("收到models列表请求")
        
        response = requests.get(f"{OLLAMA_API_BASE}/models")
        
        proxy_response = jsonify(response.json())
        proxy_response.headers.add('Access-Control-Allow-Origin', '*')
        proxy_response.headers.add('Access-Control-Allow-Methods', 'GET')
        
        return proxy_response
        
    except Exception as e:
        logger.error(f"请求处理失败: {str(e)}")
        error_response = jsonify({"error": str(e)})
        error_response.headers.add('Access-Control-Allow-Origin', '*')
        return error_response, 500

@app.route('/api/ollama/test', methods=['GET'])
def test_connection():
    """测试与Ollama的连接"""
    try:
        response = requests.get(f"{OLLAMA_API_BASE}/tags")
        if response.status_code == 200:
            return jsonify({"success": True, "message": "Ollama服务连接成功"})
        else:
            return jsonify({"success": False, "message": f"Ollama服务连接失败: {response.status_code}"})
    except Exception as e:
        return jsonify({"success": False, "message": f"Ollama服务连接失败: {str(e)}"})

def check_ollama_running():
    """检查Ollama服务是否正在运行"""
    try:
        response = requests.get(f"{OLLAMA_API_BASE}/tags", timeout=5)
        return response.status_code == 200
    except Exception as e:
        logger.debug(f"检查Ollama服务状态失败: {str(e)}")
        return False

def start_ollama_service():
    """启动Ollama服务"""
    try:
        logger.info("正在检查Ollama服务状态...")
        
        # 检查Ollama是否已经在运行
        if check_ollama_running():
            logger.info("✅ Ollama服务已经在运行")
            return True
        
        logger.info("Ollama服务未运行，正在启动...")
        
        # 根据操作系统选择启动命令
        system = platform.system()
        
        if system == "Windows":
            # Windows系统：在后台启动ollama serve
            # 使用CREATE_NEW_PROCESS_GROUP和DETACHED_PROCESS标志让进程在后台运行
            CREATE_NO_WINDOW = 0x08000000
            subprocess.Popen(
                ["ollama", "serve"],
                creationflags=subprocess.CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL
            )
        else:
            # Linux/Mac系统
            subprocess.Popen(
                ["ollama", "serve"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True
            )
        
        # 等待Ollama服务启动（最多等待10秒）
        logger.info("等待Ollama服务启动...")
        for i in range(10):
            time.sleep(1)
            if check_ollama_running():
                logger.info(f"✅ Ollama服务已成功启动（耗时{i+1}秒）")
                return True
            logger.info(f"等待中... ({i+1}/10)")
        
        logger.warning("⚠️ Ollama服务启动超时，但代理服务器将继续运行")
        logger.warning("请手动检查Ollama服务状态，或稍后重试")
        return False
        
    except FileNotFoundError:
        logger.error("❌ 未找到ollama命令，请确保Ollama已正确安装")
        logger.error("下载地址: https://ollama.ai/download")
        return False
    except Exception as e:
        logger.error(f"❌ 启动Ollama服务时发生错误: {str(e)}")
        return False

if __name__ == '__main__':
    # 创建命令行参数解析器
    parser = argparse.ArgumentParser(description='Ollama API代理服务器')
    parser.add_argument('--port', type=int, default=5000, help='代理服务器监听端口（默认：5000）')
    parser.add_argument('--no-auto-start', action='store_true', help='不自动启动Ollama服务')
    args = parser.parse_args()
    
    # 获取端口号
    port = args.port
    
    logger.info("=" * 60)
    logger.info("Ollama代理服务器正在启动...")
    logger.info("=" * 60)
    
    # 自动启动Ollama服务（除非用户指定了--no-auto-start）
    if not args.no_auto_start:
        start_ollama_service()
    else:
        logger.info("已跳过自动启动Ollama服务（使用了--no-auto-start参数）")
        logger.info("请确保Ollama服务已手动启动")
    
    logger.info("=" * 60)
    logger.info(f"✅ 代理服务器启动成功，监听端口: {port}")
    logger.info(f"📡 代理地址: http://localhost:{port}")
    logger.info(f"🔗 Ollama API: {OLLAMA_API_BASE}")
    logger.info("=" * 60)
    logger.info("提示: 按 Ctrl+C 可停止服务器")
    logger.info("=" * 60)
    
    # 注意：在生产环境中，请不要使用debug=True
    app.run(host='localhost', port=port, debug=True)