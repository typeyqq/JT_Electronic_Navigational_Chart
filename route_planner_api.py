#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
船舶路径规划API服务器
端口：5100
支持从TileServer瓦片服务器获取数据进行路径规划
"""

import sys
import os
from flask import Flask, request, jsonify
from flask_cors import CORS
import logging
from datetime import datetime
import json
import requests
import mercantile
from shapely.geometry import Point, LineString, Polygon, shape, box
from shapely.ops import unary_union
import math

# 添加auther_test目录到路径
sys.path.append(os.path.join(os.path.dirname(__file__), 'auther_test'))

app = Flask(__name__)
CORS(app)  # 启用CORS

# 配置日志
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger('RoutePlannerAPI')

# TileServer配置
TILE_SERVER_URL = "http://192.168.248.200:8080/data/"
TILE_SCALE = "1210011"  # 使用1210011比例尺

# 图层映射（小写，用于构建URL）
LAYER_IDS = {
    'lndare': f'{TILE_SCALE}_lndare_merged',  # 陆地区域
    'soundg': f'{TILE_SCALE}_soundg_merged',  # 水深点
    'coalne': f'{TILE_SCALE}_coalne_merged',  # 海岸线
    'depcnt': f'{TILE_SCALE}_depcnt_merged',  # 等深线
    'depare': f'{TILE_SCALE}_depare_merged',  # 深度区域
    'seaare': f'{TILE_SCALE}_seaare_merged',  # 海域区域
}

def get_tiles_for_bbox(bbox, zoom=8):
    """
    获取覆盖指定边界框的瓦片列表
    bbox: [min_lon, min_lat, max_lon, max_lat]
    """
    min_lon, min_lat, max_lon, max_lat = bbox
    tiles = list(mercantile.tiles(min_lon, min_lat, max_lon, max_lat, zoom))
    logger.info(f"需要获取 {len(tiles)} 个zoom={zoom}的瓦片")
    return tiles

def fetch_vector_tile(layer_id, z, x, y):
    """
    从TileServer获取矢量瓦片数据
    返回GeoJSON格式的features
    """
    url = f"{TILE_SERVER_URL}{layer_id}/{z}/{x}/{y}.pbf"
    logger.info(f"请求瓦片: {url}")
    
    try:
        response = requests.get(url, timeout=10)
        if response.status_code == 200:
            # 这里需要解析PBF格式的矢量瓦片
            # 由于解析PBF较复杂，我们使用GeoJSON端点（如果可用）
            # 或者使用vt2geojson库
            import mapbox_vector_tile
            tile_data = mapbox_vector_tile.decode(response.content)
            
            features = []
            for layer_name, layer_data in tile_data.items():
                for feature in layer_data.get('features', []):
                    features.append({
                        'type': 'Feature',
                        'geometry': feature['geometry'],
                        'properties': feature.get('properties', {})
                    })
            
            logger.info(f"成功获取瓦片 {z}/{x}/{y}，包含 {len(features)} 个要素")
            return features
        else:
            logger.warning(f"获取瓦片失败: {response.status_code}")
            return []
    except Exception as e:
        logger.error(f"获取瓦片出错: {e}")
        return []

def get_layer_data(layer_type, bbox, zoom=8):
    """
    获取指定图层在边界框内的所有数据
    """
    layer_id = LAYER_IDS.get(layer_type)
    if not layer_id:
        logger.error(f"未知的图层类型: {layer_type}")
        return []
    
    tiles = get_tiles_for_bbox(bbox, zoom)
    all_features = []
    
    for tile in tiles[:10]:  # 限制瓦片数量，避免请求过多
        features = fetch_vector_tile(layer_id, tile.z, tile.x, tile.y)
        all_features.extend(features)
    
    logger.info(f"图层 {layer_type} 共获取 {len(all_features)} 个要素")
    return all_features

def is_point_on_land(lon, lat, land_features):
    """
    判断点是否在陆地上
    """
    point = Point(lon, lat)
    for feature in land_features:
        try:
            geom = shape(feature['geometry'])
            if geom.contains(point):
                return True
        except:
            continue
    return False

def get_depth_at_point(lon, lat, soundg_features):
    """
    获取指定点的水深（米）
    """
    point = Point(lon, lat)
    min_distance = float('inf')
    depth = None
    
    # 查找最近的水深点
    for feature in soundg_features:
        try:
            geom = shape(feature['geometry'])
            if geom.geom_type == 'Point':
                dist = point.distance(geom)
                if dist < min_distance:
                    min_distance = dist
                    depth = feature['properties'].get('DEPTH', feature['properties'].get('depth'))
        except:
            continue
    
    return depth

def simple_astar_route(start, goal, land_features, grid_size=0.04):
    """
    简化的A*路径规划
    start: [lon, lat]
    goal: [lon, lat]
    land_features: 陆地要素列表
    """
    import heapq
    
    # 简化网格搜索
    def heuristic(p1, p2):
        return math.sqrt((p1[0] - p2[0])**2 + (p1[1] - p2[1])**2)
    
    # 直接返回直线路径（简化版本）
    # 实际应该实现完整的A*算法
    path_points = []
    steps = 20
    for i in range(steps + 1):
        t = i / steps
        lon = start[0] + (goal[0] - start[0]) * t
        lat = start[1] + (goal[1] - start[1]) * t
        
        # 检查是否在陆地上
        if not is_point_on_land(lon, lat, land_features):
            path_points.append([lon, lat])
    
    return path_points

@app.route('/api/plan-route', methods=['POST'])
def plan_route():
    """
    路径规划API端点
    """
    try:
        data = request.get_json()
        logger.info(f"收到路径规划请求: {data}")
        
        start = data.get('start')  # [lon, lat]
        end = data.get('end')      # [lon, lat]
        mode = data.get('mode', 'normal')
        
        if not start or not end:
            return jsonify({'error': '缺少起点或终点'}), 400
        
        # 计算边界框
        bbox = [
            min(start[0], end[0]) - 0.5,
            min(start[1], end[1]) - 0.5,
            max(start[0], end[0]) + 0.5,
            max(start[1], end[1]) + 0.5
        ]
        
        logger.info(f"计算边界框: {bbox}")
        
        # 获取陆地数据
        logger.info("正在获取陆地数据...")
        land_features = get_layer_data('lndare', bbox, zoom=8)
        
        # 执行路径规划
        logger.info("执行路径规划...")
        if mode == 'normal':
            path = simple_astar_route(start, end, land_features)
        else:
            # 其他模式暂时使用直线
            path = [start, end]
        
        # 计算距离
        total_distance = 0
        for i in range(len(path) - 1):
            p1, p2 = path[i], path[i+1]
            dist = math.sqrt((p2[0] - p1[0])**2 + (p2[1] - p1[1])**2) * 60  # 转换为海里
            total_distance += dist
        
        result = {
            'success': True,
            'path': path,
            'distance': round(total_distance, 2),
            'mode': mode,
            'waypoints': len(path)
        }
        
        logger.info(f"路径规划成功: {len(path)} 个航点, 距离 {total_distance:.2f} 海里")
        return jsonify(result)
        
    except Exception as e:
        logger.error(f"路径规划失败: {e}", exc_info=True)
        return jsonify({'error': str(e)}), 500

@app.route('/api/test', methods=['GET'])
def test():
    """测试API是否正常"""
    return jsonify({
        'status': 'ok',
        'message': '路径规划API服务运行正常',
        'tile_server': TILE_SERVER_URL,
        'scale': TILE_SCALE
    })

@app.route('/health', methods=['GET'])
def health():
    """健康检查"""
    return jsonify({'status': 'healthy'})

if __name__ == '__main__':
    logger.info("="*60)
    logger.info("船舶路径规划API服务器启动")
    logger.info("="*60)
    logger.info(f"监听端口: 5100")
    logger.info(f"TileServer: {TILE_SERVER_URL}")
    logger.info(f"比例尺: {TILE_SCALE}")
    logger.info("="*60)
    
    # 运行Flask服务器
    app.run(host='0.0.0.0', port=5100, debug=True)

