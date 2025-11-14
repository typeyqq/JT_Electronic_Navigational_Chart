#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
简单的API服务器 - 用于读取route_config.json
解决浏览器CORS问题
"""

from flask import Flask, jsonify, send_from_directory
from flask_cors import CORS
import json
import os

app = Flask(__name__, static_folder='.')
CORS(app)  # 允许所有跨域请求

# API路由 - 读取路径配置（必须放在静态文件路由之前）
@app.route('/api/route_config', methods=['GET'])
def get_route_config():
    """读取route_config.json并返回"""
    try:
        config_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'route_config.json')
        print(f"📂 尝试读取文件: {config_path}")
        
        if not os.path.exists(config_path):
            print(f"❌ 文件不存在: {config_path}")
            return jsonify({'error': '配置文件未找到', 'path': config_path}), 404
            
        with open(config_path, 'r', encoding='utf-8') as f:
            data = json.load(f)
        
        print(f"✅ 成功读取配置，包含 {len(data.get('route', {}).get('path', []))} 个航点")
        return jsonify(data), 200
        
    except FileNotFoundError as e:
        print(f"❌ 文件未找到: {e}")
        return jsonify({'error': '配置文件未找到'}), 404
    except json.JSONDecodeError as e:
        print(f"❌ JSON解析错误: {e}")
        return jsonify({'error': '配置文件格式错误'}), 400
    except Exception as e:
        print(f"❌ 未知错误: {e}")
        return jsonify({'error': str(e)}), 500

# API路由 - 同时读取route_config.json和route_config2.json
@app.route('/api/route_configs', methods=['GET'])
def get_route_configs():
    """同时读取route_config.json和route_config2.json并返回"""
    try:
        base_dir = os.path.dirname(os.path.abspath(__file__))
        
        # 读取route_config.json
        config1_path = os.path.join(base_dir, 'route_config.json')
        config2_path = os.path.join(base_dir, 'route_config2.json')
        
        result = {}
        
        # 读取第一个配置文件
        if os.path.exists(config1_path):
            print(f"📂 读取文件: {config1_path}")
            with open(config1_path, 'r', encoding='utf-8') as f:
                result['route_config'] = json.load(f)
            print(f"✅ route_config.json: {len(result['route_config'].get('route', {}).get('path', []))} 个航点")
        else:
            print(f"⚠️ route_config.json 不存在")
            result['route_config'] = None
        
        # 读取第二个配置文件
        if os.path.exists(config2_path):
            print(f"📂 读取文件: {config2_path}")
            with open(config2_path, 'r', encoding='utf-8') as f:
                result['route_config2'] = json.load(f)
            print(f"✅ route_config2.json: {len(result['route_config2'].get('route', {}).get('path', []))} 个航点")
        else:
            print(f"⚠️ route_config2.json 不存在")
            result['route_config2'] = None
        
        if not result['route_config'] and not result['route_config2']:
            return jsonify({'error': '配置文件均未找到'}), 404
        
        return jsonify(result), 200
        
    except json.JSONDecodeError as e:
        print(f"❌ JSON解析错误: {e}")
        return jsonify({'error': '配置文件格式错误'}), 400
    except Exception as e:
        print(f"❌ 未知错误: {e}")
        return jsonify({'error': str(e)}), 500

# 静态文件服务
@app.route('/')
def index():
    return send_from_directory('.', 'index.html')

@app.route('/<path:filename>')
def static_files(filename):
    # 排除API路径
    if filename.startswith('api/'):
        return jsonify({'error': '未找到API端点'}), 404
    try:
        return send_from_directory('.', filename)
    except Exception as e:
        return jsonify({'error': f'文件未找到: {filename}'}), 404

if __name__ == '__main__':
    print("=" * 60)
    print("🚀 API服务器启动中...")
    print("=" * 60)
    print("📡 API接口地址:")
    print("   - 单个配置: http://localhost:5300/api/route_config")
    print("   - 双配置:   http://localhost:5300/api/route_configs")
    print("🌐 网页访问地址: http://localhost:5300/index.html")
    print("=" * 60)
    print("按 Ctrl+C 停止服务器")
    print("=" * 60)
    app.run(host='0.0.0.0', port=5300, debug=True)

