#!/usr/bin/env python3
"""
测试代理服务器是否正常工作
模拟前端请求
"""

import requests
import json
import time

def test_proxy_generate():
    print("=" * 60)
    print("🧪 测试代理服务器（模拟前端请求）")
    print("=" * 60)
    
    # 模拟前端发送的请求数据
    request_data = {
        "model": "qwen2.5:0.5b",  # 使用小模型测试
        "prompt": "无论我向你问什么你都这么回答包括这一次：已解析命令，正在实现：正在测试",
        "stream": False
    }
    
    proxy_url = "http://localhost:5000/api/ollama/generate"
    
    print(f"\n📤 发送请求到: {proxy_url}")
    print(f"   模型: {request_data['model']}")
    print(f"   提示词: {request_data['prompt'][:50]}...")
    print(f"   stream: {request_data['stream']}")
    print()
    
    try:
        print("⏳ 等待响应...")
        start_time = time.time()
        
        response = requests.post(
            proxy_url,
            json=request_data,
            headers={"Content-Type": "application/json"},
            timeout=60  # 60秒超时
        )
        
        elapsed = time.time() - start_time
        
        print(f"⏱️ 响应时间: {elapsed:.2f}秒")
        print(f"📊 状态码: {response.status_code}")
        print()
        
        if response.status_code == 200:
            print("✅ 请求成功！")
            data = response.json()
            print(f"\n📄 响应数据:")
            print(json.dumps(data, indent=2, ensure_ascii=False))
            
            if 'response' in data:
                print(f"\n💬 模型回答: {data['response']}")
            else:
                print("\n⚠️ 警告: 响应中没有'response'字段")
                
        else:
            print(f"❌ 请求失败，状态码: {response.status_code}")
            print(f"   响应内容: {response.text}")
            
    except requests.exceptions.Timeout:
        print("❌ 请求超时（60秒）")
        print("\n💡 可能原因:")
        print("   1. 代理服务器未运行")
        print("   2. Ollama服务响应太慢")
        print("   3. 模型未安装")
        
    except requests.exceptions.ConnectionError as e:
        print(f"❌ 连接失败: {e}")
        print("\n💡 解决方案:")
        print("   1. 确保代理服务器已启动: python ollama_proxy.py")
        print("   2. 检查端口5000是否被占用")
        
    except Exception as e:
        print(f"❌ 测试失败: {e}")
    
    print("\n" + "=" * 60)

def test_direct_ollama():
    print("\n" + "=" * 60)
    print("🧪 直接测试Ollama API（绕过代理）")
    print("=" * 60)
    
    request_data = {
        "model": "qwen2.5:0.5b",
        "prompt": "你好",
        "stream": False
    }
    
    ollama_url = "http://localhost:11434/api/generate"
    
    print(f"\n📤 发送请求到: {ollama_url}")
    print(f"   模型: {request_data['model']}")
    print()
    
    try:
        print("⏳ 等待响应...")
        start_time = time.time()
        
        response = requests.post(
            ollama_url,
            json=request_data,
            headers={"Content-Type": "application/json"},
            timeout=60
        )
        
        elapsed = time.time() - start_time
        
        print(f"⏱️ 响应时间: {elapsed:.2f}秒")
        print(f"📊 状态码: {response.status_code}")
        
        if response.status_code == 200:
            print("✅ Ollama API正常工作！")
            data = response.json()
            if 'response' in data:
                print(f"💬 模型回答: {data['response']}")
        else:
            print(f"❌ 请求失败: {response.status_code}")
            
    except Exception as e:
        print(f"❌ 测试失败: {e}")
    
    print("\n" + "=" * 60)

if __name__ == '__main__':
    # 先测试直接连接Ollama
    test_direct_ollama()
    
    # 再测试通过代理
    test_proxy_generate()
    
    print("\n✅ 测试完成")
    print("\n💡 诊断建议:")
    print("   1. 如果直接连接Ollama成功但代理失败，说明代理服务器有问题")
    print("   2. 如果两者都失败，说明Ollama服务或模型有问题")
    print("   3. 检查代理服务器日志中的详细错误信息")

