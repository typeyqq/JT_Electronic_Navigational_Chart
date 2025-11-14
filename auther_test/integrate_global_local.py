#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
整合全局路径规划(mode2.py A*) 和 局部路径规划(APF.py)
"""

import sys
import os
import numpy as np
import matplotlib
matplotlib.use('TkAgg')  # 使用交互式后端
import matplotlib.pyplot as plt
from matplotlib.patches import Circle
import matplotlib.animation as animation

# 导入mode2.py的主函数
import mode2

# 导入APF.py的类
from APF import OwnShip, DynamicObstacleShip, StaticObstacleShip, RestrictedArea, LocalPathPlanner, MapEnvironment

# 设置中文字体
plt.rcParams['font.sans-serif'] = ['SimHei', 'Microsoft YaHei', 'Arial Unicode MS']
plt.rcParams['axes.unicode_minus'] = False


def run_integrated_planning(start, goal, obstacles_config=None):
    """
    执行整合的路径规划
    
    参数:
        start: [lon, lat] 起点
        goal: [lon, lat] 终点
        obstacles_config: 障碍物配置（可选）
            {
                'static': [(lon, lat, ship_id), ...],
                'dynamic': [(lon, lat, ship_id, speed, heading), ...],
                'restricted': [(center_lon, center_lat, width, height, area_id), ...]
            }
    """
    print("="*80)
    print("🚢 整合路径规划：全局A* + 局部APF")
    print("="*80)
    
    # ==================== 步骤1: 全局路径规划 (mode2.py A*) ====================
    print("\n" + "="*80)
    print("📍 步骤1: 全局路径规划 (A* 算法避开陆地)")
    print("="*80)
    
    # 设置mode2的全局参数
    mode2.START = tuple(start)
    mode2.GOAL = tuple(goal)
    mode2.MODE = 'normal'
    
    # 计算边界框（动态调整margin）
    distance_deg = max(abs(goal[0] - start[0]), abs(goal[1] - start[1]))
    if distance_deg > 3.0:
        margin = 2.0
    elif distance_deg > 1.5:
        margin = 1.5
    elif distance_deg > 0.5:
        margin = 1.0
    else:
        margin = 0.5
    
    print(f"航线跨度: {distance_deg:.2f}度, 边界扩展: {margin}度")
    
    bbox = [
        min(start[0], goal[0]) - margin,
        min(start[1], goal[1]) - margin,
        max(start[0], goal[0]) + margin,
        max(start[1], goal[1]) + margin
    ]
    mode2.EXTENT = [bbox[0], bbox[2], bbox[1], bbox[3]]  # [lon_min, lon_max, lat_min, lat_max]
    
    print(f"边界框: {mode2.EXTENT}")
    
    # 调用mode2.main()获取全局路径
    try:
        result = mode2.main()
        
        if result is None or 'smooth_path' not in result:
            print("\n❌ 全局路径规划失败！")
            return None
        
        smooth_path = result['smooth_path']
        waypoints = result['waypoints']
        
        print(f"\n✓ 全局路径规划成功！")
        print(f"  平滑路径点数: {len(smooth_path[0])}")
        print(f"  航路点数: {len(waypoints)}")
        print(f"  总航程: {result['total_nm']:.1f} 海里")
        
    except Exception as e:
        print(f"\n❌ 全局路径规划失败: {e}")
        import traceback
        traceback.print_exc()
        return None
    
    # ==================== 步骤2: 局部路径规划 (APF 避障) ====================
    print("\n" + "="*80)
    print("🎯 步骤2: 局部路径规划 (APF 算法避开动态障碍物)")
    print("="*80)
    
    # 创建本船，使用mode2的路径作为预定义路径
    own_ship = OwnShip(
        x=start[0], 
        y=start[1], 
        target_x=goal[0], 
        target_y=goal[1],
        predefined_path=smooth_path  # 传入mode2的平滑路径
    )
    
    # 创建障碍物
    static_obstacles = []
    dynamic_obstacles = []
    restricted_areas = []
    
    if obstacles_config:
        # 静态障碍船
        if 'static' in obstacles_config:
            for i, (lon, lat, ship_id) in enumerate(obstacles_config['static']):
                static_obstacles.append(StaticObstacleShip(lon, lat, ship_id))
        
        # 动态障碍船
        if 'dynamic' in obstacles_config:
            for i, (lon, lat, ship_id, speed, heading) in enumerate(obstacles_config['dynamic']):
                dynamic_obstacles.append(DynamicObstacleShip(lon, lat, ship_id, speed=speed, heading=heading))
        
        # 禁航区
        if 'restricted' in obstacles_config:
            for i, (center_lon, center_lat, width, height, area_id) in enumerate(obstacles_config['restricted']):
                restricted_areas.append(RestrictedArea(center_lon, center_lat, width, height, area_id))
    
    print(f"障碍物配置:")
    print(f"  静态障碍船: {len(static_obstacles)}")
    print(f"  动态障碍船: {len(dynamic_obstacles)}")
    print(f"  禁航区: {len(restricted_areas)}")
    
    # 创建局部路径规划器
    planner = LocalPathPlanner()
    
    # 创建地图环境（加载GeoJSON）
    map_env = MapEnvironment()
    
    # ==================== 步骤3: APF仿真 ====================
    print("\n" + "="*80)
    print("⚙️ 步骤3: 执行APF动态避障仿真")
    print("="*80)
    
    # 仿真参数
    dt = 1.0  # 时间步长（分钟）
    max_steps = 5000
    
    # 仿真主循环
    for step in range(max_steps):
        # 计算距离终点的距离
        distance_to_goal = own_ship.distance_to_target()
        
        if distance_to_goal < 0.005:  # 到达终点
            print(f"\n✓ 本船已到达终点！ (步数: {step})")
            break
        
        # 计算APF力
        f_att_x, f_att_y = planner.attractive_force(own_ship)
        
        f_rep_x = 0.0
        f_rep_y = 0.0
        
        # 静态障碍物斥力
        for obs in static_obstacles:
            fx, fy = planner.repulsive_force_static(own_ship, obs)
            f_rep_x += fx
            f_rep_y += fy
        
        # 动态障碍物斥力
        for obs in dynamic_obstacles:
            fx, fy = planner.repulsive_force_dynamic(own_ship, obs)
            f_rep_x += fx
            f_rep_y += fy
        
        # 禁航区斥力
        for area in restricted_areas:
            fx, fy = planner.repulsive_force_restricted_area(own_ship, area)
            f_rep_x += fx
            f_rep_y += fy
        
        # 更新本船位置
        planner.update_ship(own_ship, f_att_x + f_rep_x, f_att_y + f_rep_y, dt)
        
        # 更新动态障碍船位置
        for obs in dynamic_obstacles:
            obs.update_position(dt)
        
        # 每100步打印一次进度
        if step % 100 == 0:
            print(f"  步数: {step}, 距终点: {distance_to_goal:.4f}度 ({distance_to_goal*111:.1f}公里)")
    
    if step >= max_steps - 1:
        print(f"\n⚠️ 达到最大步数限制 ({max_steps})，仿真结束")
    
    # ==================== 步骤4: 可视化对比 ====================
    print("\n" + "="*80)
    print("📊 步骤4: 可视化结果")
    print("="*80)
    
    # 创建图形
    fig, ax = plt.subplots(figsize=(16, 12))
    
    # 绘制海图背景（使用mode2的地图环境）
    if map_env.land_areas is not None and len(map_env.land_areas) > 0:
        map_env.land_areas.plot(ax=ax, color='#D2B48C', edgecolor='#8B7355', linewidth=0.5, alpha=0.8, label='陆地')
    
    if map_env.coastlines_data is not None and len(map_env.coastlines_data) > 0:
        map_env.coastlines_data.plot(ax=ax, color='#654321', linewidth=1.0, alpha=0.9, label='海岸线')
    
    if map_env.depth_contours is not None and len(map_env.depth_contours) > 0:
        map_env.depth_contours.plot(ax=ax, color='#4682B4', linewidth=0.5, alpha=0.4, linestyle='--', label='等深线')
    
    # 绘制mode2全局路径（蓝色虚线）
    ax.plot(smooth_path[0], smooth_path[1], 
            color='#1E90FF', linewidth=3, linestyle='--', 
            label='全局路径 (A* 避陆地)', alpha=0.7, zorder=5)
    
    # 绘制APF局部路径（红色实线）
    ax.plot(own_ship.path_x, own_ship.path_y, 
            color='#FF4500', linewidth=2, linestyle='-', 
            label='实际航迹 (APF 局部避障)', zorder=6)
    
    # 绘制起点和终点
    ax.plot(start[0], start[1], 'go', markersize=15, label='起点', zorder=10)
    ax.plot(goal[0], goal[1], 'r*', markersize=20, label='终点', zorder=10)
    
    # 绘制航路点
    for i, wp in enumerate(waypoints):
        if wp['type'] == 'turning':
            ax.plot(wp['lon'], wp['lat'], 'y^', markersize=8, zorder=8)
    
    # 绘制障碍物
    for obs in static_obstacles:
        circle = Circle((obs.x, obs.y), obs.radius, color='gray', alpha=0.6, zorder=7)
        ax.add_patch(circle)
        ax.plot(obs.x, obs.y, 'ks', markersize=8)
    
    for obs in dynamic_obstacles:
        circle = Circle((obs.x, obs.y), obs.radius, color='orange', alpha=0.5, zorder=7)
        ax.add_patch(circle)
        ax.plot(obs.x, obs.y, 'ko', markersize=8)
        # 绘制动态障碍物轨迹
        ax.plot(obs.path_x, obs.path_y, 'orange', linewidth=1, alpha=0.4, linestyle=':')
    
    for area in restricted_areas:
        from matplotlib.patches import Rectangle
        rect = Rectangle(
            (area.center_x - area.width/2, area.center_y - area.height/2),
            area.width, area.height,
            color='red', alpha=0.3, zorder=7
        )
        ax.add_patch(rect)
    
    # 设置坐标轴
    ax.set_xlabel('经度 (°E)', fontsize=12)
    ax.set_ylabel('纬度 (°N)', fontsize=12)
    ax.set_title(f'整合路径规划：全局A* + 局部APF\n起点({start[0]:.2f}°E, {start[1]:.2f}°N) → 终点({goal[0]:.2f}°E, {goal[1]:.2f}°N)', 
                fontsize=14, fontweight='bold')
    
    ax.legend(loc='upper left', bbox_to_anchor=(1.01, 1.0), fontsize=10, frameon=True)
    ax.grid(True, alpha=0.3)
    ax.set_aspect('equal')
    
    # 调整布局
    plt.tight_layout(rect=[0, 0, 0.85, 1])
    
    print("\n✓ 可视化完成，正在显示...")
    plt.show()
    
    # 返回结果
    return {
        'mode2_result': result,
        'own_ship': own_ship,
        'static_obstacles': static_obstacles,
        'dynamic_obstacles': dynamic_obstacles,
        'restricted_areas': restricted_areas,
        'simulation_steps': step
    }


if __name__ == '__main__':
    print("\n" + "="*80)
    print("🚢 整合全局路径规划(mode2.py) + 局部路径规划(APF.py)")
    print("="*80)
    
    # ==================== 用户输入 ====================
    print("\n请输入起点和终点坐标:")
    
    # 默认值：大连附近
    default_start = [121.70, 38.74]
    default_goal = [120.50, 35.84]
    
    try:
        start_input = input(f"起点 [经度, 纬度] (默认: {default_start}): ").strip()
        if start_input:
            start = [float(x.strip()) for x in start_input.split(',')]
        else:
            start = default_start
        
        goal_input = input(f"终点 [经度, 纬度] (默认: {default_goal}): ").strip()
        if goal_input:
            goal = [float(x.strip()) for x in goal_input.split(',')]
        else:
            goal = default_goal
    except:
        print("输入格式错误，使用默认值")
        start = default_start
        goal = default_goal
    
    print(f"\n起点: {start}")
    print(f"终点: {goal}")
    
    # ==================== 障碍物配置（可选） ====================
    print("\n是否添加障碍物？(y/n, 默认n): ", end='')
    add_obstacles = input().strip().lower()
    
    obstacles_config = None
    
    if add_obstacles == 'y':
        # 示例：在路径中间添加一些障碍物
        mid_lon = (start[0] + goal[0]) / 2
        mid_lat = (start[1] + goal[1]) / 2
        
        obstacles_config = {
            'static': [
                (mid_lon + 0.1, mid_lat, 'S1'),
            ],
            'dynamic': [
                (mid_lon - 0.15, mid_lat + 0.1, 'D1', 30.0, np.pi/4),  # 速度30节，航向45度
            ],
            'restricted': []
        }
        print("已添加示例障碍物")
    
    # ==================== 执行整合规划 ====================
    result = run_integrated_planning(start, goal, obstacles_config)
    
    if result:
        print("\n" + "="*80)
        print("✅ 整合路径规划完成！")
        print("="*80)
        print(f"仿真步数: {result['simulation_steps']}")
        print(f"全局路径总航程: {result['mode2_result']['total_nm']:.1f} 海里")
        print(f"实际航迹点数: {len(result['own_ship'].path_x)}")
    else:
        print("\n❌ 路径规划失败")

