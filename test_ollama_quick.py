#!/usr/bin/env python3
"""
快速诊断Ollama连接问题
"""

import requests
import time
import sys

OLLAMA_API = "http://localhost:11434/api"

def test_ollama():
    print("=" * 60)
    print("🔍 Ollama快速诊断工具")
    print("=" * 60)
    
    # 测试1：检查服务是否运行
    print("\n📋 测试1：检查Ollama服务是否运行...")
    try:
        response = requests.get(f"{OLLAMA_API}/tags", timeout=5)
        if response.status_code == 200:
            print("✅ Ollama服务正常运行")
            data = response.json()
            models = data.get('models', [])
            print(f"   已安装的模型数量: {len(models)}")
            if models:
                print("   模型列表:")
                for model in models:
                    print(f"     - {model.get('name', 'unknown')}")
        else:
            print(f"❌ Ollama服务异常，状态码: {response.status_code}")
            sys.exit(1)
    except Exception as e:
        print(f"❌ 无法连接到Ollama服务: {e}")
        print("\n💡 解决方案:")
        print("   1. 确保Ollama已安装")
        print("   2. 运行命令: ollama serve")
        sys.exit(1)
    
    # 测试2：测试小模型生成（快速）
    print("\n📋 测试2：测试qwen2.5:0.5b模型（小模型，快速）...")
    test_model = "qwen2.5:0.5b"
    
    try:
        print(f"   发送请求到模型 {test_model}...")
        start_time = time.time()
        
        response = requests.post(
            f"{OLLAMA_API}/generate",
            json={
                "model": test_model,
                "prompt": "你好",
                "stream": False
            },
            timeout=30  # 30秒超时
        )
        
        elapsed = time.time() - start_time
        
        if response.status_code == 200:
            data = response.json()
            result = data.get('response', '')
            print(f"✅ 模型响应成功！")
            print(f"   响应时间: {elapsed:.2f}秒")
            print(f"   响应内容: {result[:100]}...")
        else:
            print(f"❌ 模型响应失败，状态码: {response.status_code}")
            print(f"   错误信息: {response.text}")
            
    except requests.exceptions.Timeout:
        print(f"❌ 模型响应超时（超过30秒）")
        print(f"\n💡 可能原因:")
        print(f"   1. 模型{test_model}未安装，正在首次下载")
        print(f"   2. 系统资源不足（CPU/内存）")
        print(f"\n💡 解决方案:")
        print(f"   运行命令: ollama pull {test_model}")
        
    except Exception as e:
        print(f"❌ 测试失败: {e}")
    
    # 测试3：测试大模型
    print(f"\n📋 测试3：测试qwen3:8b模型（大模型，可能较慢）...")
    test_model2 = "qwen3:8b"
    
    try:
        print(f"   发送请求到模型 {test_model2}...")
        start_time = time.time()
        
        response = requests.post(
            f"{OLLAMA_API}/generate",
            json={
                "model": test_model2,
                "prompt": "你好",
                "stream": False
            },
            timeout=60  # 60秒超时
        )
        
        elapsed = time.time() - start_time
        
        if response.status_code == 200:
            data = response.json()
            result = data.get('response', '')
            print(f"✅ 模型响应成功！")
            print(f"   响应时间: {elapsed:.2f}秒")
            print(f"   响应内容: {result[:100]}...")
            
            if elapsed > 10:
                print(f"\n⚠️ 警告: 响应时间较长（{elapsed:.2f}秒）")
                print(f"   建议使用更小的模型（如 qwen2.5:0.5b）")
        else:
            print(f"❌ 模型响应失败，状态码: {response.status_code}")
            if response.status_code == 404:
                print(f"\n💡 模型未安装，运行命令: ollama pull {test_model2}")
            
    except requests.exceptions.Timeout:
        print(f"❌ 模型响应超时（超过60秒）")
        print(f"\n💡 建议: 使用更小的模型，如 qwen2.5:0.5b")
        
    except Exception as e:
        print(f"❌ 测试失败: {e}")
    
    print("\n" + "=" * 60)
    print("✅ 诊断完成")
    print("=" * 60)
    print("\n💡 推荐配置:")
    print("   使用模型: qwen2.5:0.5b（响应快，资源占用少）")
    print("   如果需要更好的效果，可以使用 qwen2.5:1.5b 或 qwen2.5:3b")
    print("=" * 60)

if __name__ == '__main__':
    test_ollama()

