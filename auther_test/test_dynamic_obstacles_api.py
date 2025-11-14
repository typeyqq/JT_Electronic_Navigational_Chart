"""
测试APF动态障碍船API配置功能
"""
import requests
import json
import time

BASE_URL = 'http://localhost:5400'

def test_health():
    """测试服务器健康状态"""
    print("\n=== 测试1: 健康检查 ===")
    try:
        response = requests.get(f'{BASE_URL}/api/health', timeout=5)
        print(f"状态码: {response.status_code}")
        print(f"响应: {response.json()}")
        return response.status_code == 200
    except Exception as e:
        print(f"❌ 健康检查失败: {e}")
        return False

def test_send_obstacles_config():
    """测试发送障碍物配置"""
    print("\n=== 测试2: 发送障碍物配置 ===")
    
    # 准备测试数据
    config_data = {
        "obstacles": {
            "dynamic_ships": [
                {
                    "id": 101,
                    "lon": 121.5,
                    "lat": 38.2,
                    "speed": 30.0,
                    "heading": 45.0
                },
                {
                    "id": 102,
                    "lon": 121.8,
                    "lat": 37.9,
                    "speed": 25.0,
                    "heading": 180.0
                }
            ],
            "static_ships": [
                {
                    "id": 1,
                    "lon": 121.3,
                    "lat": 37.5,
                    "size": 1.0
                }
            ],
            "restricted_areas": []
        }
    }
    
    try:
        response = requests.post(
            f'{BASE_URL}/api/obstacles_config',
            json=config_data,
            headers={'Content-Type': 'application/json'},
            timeout=5
        )
        print(f"状态码: {response.status_code}")
        result = response.json()
        print(f"响应: {json.dumps(result, indent=2, ensure_ascii=False)}")
        return response.status_code == 200
    except Exception as e:
        print(f"❌ 发送障碍物配置失败: {e}")
        return False

def test_send_complete_config():
    """测试发送完整配置（路径+障碍物）"""
    print("\n=== 测试3: 发送完整配置 ===")
    
    # 准备测试数据
    complete_config = {
        "version": "1.0",
        "timestamp": "2025-11-12T00:00:00.000Z",
        "route": {
            "start": [121.686, 38.982],
            "end": [120.446, 36.022],
            "distance": 257.21,
            "waypoints": 3,
            "path": [
                [121.686, 38.982],
                [121.5, 38.0],
                [120.446, 36.022]
            ]
        },
        "obstacles": {
            "dynamic_ships": [
                {
                    "id": 201,
                    "lon": 121.4,
                    "lat": 38.1,
                    "speed": 35.0,
                    "heading": 90.0
                }
            ]
        }
    }
    
    try:
        response = requests.post(
            f'{BASE_URL}/api/route_config',
            json=complete_config,
            headers={'Content-Type': 'application/json'},
            timeout=5
        )
        print(f"状态码: {response.status_code}")
        result = response.json()
        print(f"响应: {json.dumps(result, indent=2, ensure_ascii=False)}")
        return response.status_code == 200
    except Exception as e:
        print(f"❌ 发送完整配置失败: {e}")
        return False

def test_get_config():
    """测试获取当前配置"""
    print("\n=== 测试4: 获取当前配置 ===")
    
    try:
        response = requests.get(f'{BASE_URL}/api/route_config', timeout=5)
        print(f"状态码: {response.status_code}")
        if response.status_code == 200:
            result = response.json()
            print(f"配置数据:")
            print(f"  - 版本: {result.get('version', 'N/A')}")
            if 'route' in result:
                print(f"  - 路径点数: {result['route'].get('waypoints', 'N/A')}")
            if 'obstacles' in result:
                obstacles = result['obstacles']
                print(f"  - 动态障碍船: {len(obstacles.get('dynamic_ships', []))} 艘")
                print(f"  - 静态障碍船: {len(obstacles.get('static_ships', []))} 艘")
        return response.status_code == 200
    except Exception as e:
        print(f"❌ 获取配置失败: {e}")
        return False

def run_all_tests():
    """运行所有测试"""
    print("=" * 60)
    print("APF 动态障碍船API配置功能测试")
    print("=" * 60)
    
    print("\n⚠️  请确保APF服务器正在运行（端口5400）")
    print("   运行命令: python APF(2).py\n")
    
    time.sleep(1)
    
    results = []
    
    # 测试1: 健康检查
    results.append(("健康检查", test_health()))
    time.sleep(0.5)
    
    # 测试2: 发送障碍物配置
    results.append(("发送障碍物配置", test_send_obstacles_config()))
    time.sleep(0.5)
    
    # 测试3: 发送完整配置
    results.append(("发送完整配置", test_send_complete_config()))
    time.sleep(0.5)
    
    # 测试4: 获取配置
    results.append(("获取当前配置", test_get_config()))
    
    # 打印测试结果
    print("\n" + "=" * 60)
    print("测试结果汇总")
    print("=" * 60)
    for test_name, result in results:
        status = "✅ 通过" if result else "❌ 失败"
        print(f"{test_name}: {status}")
    
    passed = sum(1 for _, result in results if result)
    total = len(results)
    print(f"\n总计: {passed}/{total} 通过")
    print("=" * 60)

if __name__ == "__main__":
    run_all_tests()

