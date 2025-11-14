# -*- coding: utf-8 -*-
"""
船舶路径规划系统 - 双模式版本

功能模式：
1. 普通寻路功能：A*算法找最短安全路径
2. 沿线航行功能：沿经线/纬线航行，仅在遇到障碍时绕路

主要特点：
- 自动调整海图显示范围
- 基于GeoJSON数据的水深信息
- 动画展示寻路过程
- 支持中文显示
- 增强的线段安全检查

版本：双模式增强版
日期：2025年10月8日
"""
import heapq
from math import gcd
import time
import warnings

import cartopy.crs as ccrs
import cartopy.feature as cfeature
import geopandas as gpd
import matplotlib.pyplot as plt
from matplotlib.ticker import MultipleLocator
import numpy as np
from pyproj import Geod
from scipy.interpolate import splev, splprep
from scipy.spatial.distance import cdist
from shapely.geometry import Point
from shapely.prepared import prep
warnings.filterwarnings("ignore", message=".*libpng warning.*")



# -------------------- 参数（调这儿） --------------------
# 全局参数 - 会在用户输入后更新
START = None       # 起点 (lon, lat)
GOAL = None        # 终点 (lon, lat)
EXTENT = None      # 绘图范围 [lon_min, lon_max, lat_min, lat_max]
MODE = None        # 'normal', 'line', 'coastal'
DIRECTION = None   # 'north', 'south', 'east', 'west'
DISTANCE_NM = None # 距离（海里）

# 沿岸航行模式参数
IDEAL_SHORE_DISTANCE = 8.0         # 理想离岸距离（海里）
MAX_SHORE_DISTANCE = 1500.0          # 最大偏离距离（海里）
COASTAL_REWARD_WEIGHT = 1.5        # 靠岸奖励权重

LON_STEP = 0.04               # 栅格分辨率（度）- 跨海航行使用较粗分辨率
LAT_STEP = 0.04
DOT_SIZE = 0.5               # 栅格点绘图大小

# 水深/地形安全设置
MIN_SAFE_DEPTH = 20.0        # 最小安全水深（米）
LAND_ELEVATION = 100000.0    # 陆地高度赋值（米）

# 可选：靠港距离（米制通过函数转换），若不需要可忽略
MIN_SHORE_DISTANCE = 5.0      # 岸岛最小距离（海里）- 航行时保持的最小安全距离
PORT_APPROACH_DISTANCE = 5.0  # 靠港宽裕距离（海里）- 起点终点附近允许更近距离

# GeoJSON 数据文件（使用 1210011 中的完整海图数据）
GEOJSON_DIR = '1210011/geojson_ok'
LNDARE_FILE = f'{GEOJSON_DIR}/LNDARE.geojson'    # 陆地区域
COALNE_FILE = f'{GEOJSON_DIR}/COALNE.geojson'    # 海岸线
DEPCNT_FILE = f'{GEOJSON_DIR}/DEPCNT.geojson'    # 等深线
SOUNDG_FILE = f'{GEOJSON_DIR}/SOUNDG.geojson'    # 水深点数据
SEAARE_FILE = f'{GEOJSON_DIR}/SEAARE.geojson'    # 海域区域
DEPARE_FILE = f'{GEOJSON_DIR}/DEPARE.geojson'    # 深度区域数据

# 路径平滑（样条插值）参数
SMOOTHING_ENABLED = True           # 是否启用样条平滑
SPLINE_SMOOTHNESS = 0              # 样条平滑度参数 s (0=通过所有点，越大越平滑)
SPLINE_POINTS_MULTIPLIER =5      # 每个原始段插值多少个点（控制平滑航线的细腻度）

# 转向点检测与显示
SHOW_TURNING_POINTS = True         # 是否显示转向点
TURNING_ANGLE_THRESHOLD = 5.0     # 转向角度阈值（度），大于此值视为转向点

# 航路点设计
SHOW_WAYPOINTS = True              # 是否生成航路点信息（起点、转向点、终点）

# ==================== 用户输入功能 ====================
# 全局航段列表（需要在参数获取函数之前定义）
route_segments = []

def get_next_segment_start():
    """获取下一段航线的建议起点（上一段的终点）"""
    if route_segments:
        return route_segments[-1].goal
    return None

def get_user_mode():
    """获取用户选择的功能模式"""
    print("\n" + "="*60)
    print("船舶路径规划系统 - 功能选择")
    print("="*60)
    print("\n请选择功能模式：")
    print("1. 普通寻路功能 - A*算法找最短安全路径")
    print("2. 沿线航行功能 - 沿经线/纬线航行，遇障碍绕路")
    print("3. 沿岸航行功能 - 在保证安全下尽可能靠近海岸航行")
    
    while True:
        choice = input("\n请输入选择 (1/2/3): ").strip()
        if choice == '1':
            return 'normal'
        elif choice == '2':
            return 'line'
        elif choice == '3':
            return 'coastal'
        else:
            print("❌ 无效输入，请输入1、2或3")

def get_normal_mode_params():
    """获取普通寻路模式的参数"""
    global START, GOAL, EXTENT, MIN_SAFE_DEPTH, MIN_SHORE_DISTANCE
    
    print("\n" + "-"*60)
    print("普通寻路模式 - 参数设置")
    print("-"*60)
    
    # 起点
    suggested_start = get_next_segment_start()
    if suggested_start:
        print(f"\n💡 建议起点（上一段终点）: ({suggested_start[0]:.4f}°E, {suggested_start[1]:.4f}°N)")
        use_suggested = input("是否使用建议起点？(y/n，回车默认y): ").strip().lower()
        if use_suggested in ['', 'y', 'yes', '是']:
            START = suggested_start
            print(f"✓ 已设置起点: ({START[0]:.4f}°E, {START[1]:.4f}°N)")
        else:
            print("\n请输入起点坐标：")
            try:
                start_lon = float(input("  起点经度 (°E): ").strip())
                start_lat = float(input("  起点纬度 (°N): ").strip())
                START = (start_lon, start_lat)
            except:
                print("输入错误，使用默认起点（大连）")
                START = (121.75, 38.86)
    else:
        print("\n请输入起点坐标：")
        try:
            start_lon = float(input("  起点经度 (°E): ").strip())
            start_lat = float(input("  起点纬度 (°N): ").strip())
            START = (start_lon, start_lat)
        except:
            print("输入错误，使用默认起点（大连）")
            START = (121.75, 38.86)
    
    # 终点
    print("\n请输入终点坐标：")
    try:
        goal_lon = float(input("  终点经度 (°E): ").strip())
        goal_lat = float(input("  终点纬度 (°N): ").strip())
        GOAL = (goal_lon, goal_lat)
    except:
        print("输入错误，使用默认终点（青岛）")
        GOAL = (120.60, 35.88)
    
    # 固定海图范围（大连-青岛区域）
    EXTENT = [119.5, 124.5, 35.5, 39.5]
    print(f"✓ 海图范围（固定）: [{EXTENT[0]:.2f}, {EXTENT[1]:.2f}, {EXTENT[2]:.2f}, {EXTENT[3]:.2f}]")
    
    # 最小安全水深
    try:
        depth_input = input(f"\n请输入最小安全水深（米，默认{MIN_SAFE_DEPTH}m）: ").strip()
        if depth_input:
            MIN_SAFE_DEPTH = float(depth_input)
    except:
        pass
    
    # 岸岛最小距离
    try:
        shore_input = input(f"请输入岸岛最小距离（海里，默认{MIN_SHORE_DISTANCE}NM）: ").strip()
        if shore_input:
            MIN_SHORE_DISTANCE = float(shore_input)
    except:
        pass
    
    print(f"\n✓ 起点: ({START[0]:.2f}°E, {START[1]:.2f}°N)")
    print(f"✓ 终点: ({GOAL[0]:.2f}°E, {GOAL[1]:.2f}°N)")
    print(f"✓ 海图范围: [{EXTENT[0]:.2f}, {EXTENT[1]:.2f}, {EXTENT[2]:.2f}, {EXTENT[3]:.2f}]")
    print(f"✓ 最小安全水深: {MIN_SAFE_DEPTH}m")
    print(f"✓ 岸岛最小距离: {MIN_SHORE_DISTANCE}海里")

def get_line_mode_params():
    """获取沿线航行模式的参数"""
    global START, GOAL, EXTENT, DIRECTION, DISTANCE_NM, MIN_SAFE_DEPTH, MIN_SHORE_DISTANCE
    
    print("\n" + "-"*60)
    print("沿线航行模式 - 参数设置")
    print("-"*60)
    print("💡 沿经线或纬线航行，遇到障碍物时绕路")
    
    # 起点
    suggested_start = get_next_segment_start()
    if suggested_start:
        print(f"\n💡 建议起点（上一段终点）: ({suggested_start[0]:.4f}°E, {suggested_start[1]:.4f}°N)")
        use_suggested = input("是否使用建议起点？(y/n，回车默认y): ").strip().lower()
        if use_suggested in ['', 'y', 'yes', '是']:
            START = suggested_start
            print(f"✓ 已设置起点: ({START[0]:.4f}°E, {START[1]:.4f}°N)")
        else:
            print("\n请输入起点坐标：")
            try:
                start_lon = float(input("  起点经度 (°E): ").strip())
                start_lat = float(input("  起点纬度 (°N): ").strip())
                START = (start_lon, start_lat)
            except:
                print("输入错误，使用默认起点（大连）")
                START = (121.75, 38.86)
    else:
        print("\n请输入起点坐标：")
        try:
            start_lon = float(input("  起点经度 (°E): ").strip())
            start_lat = float(input("  起点纬度 (°N): ").strip())
            START = (start_lon, start_lat)
        except:
            print("输入错误，使用默认起点（大连）")
            START = (121.75, 38.86)
    
    # 终点
    print("\n请输入终点坐标：")
    try:
        goal_lon = float(input("  终点经度 (°E): ").strip())
        goal_lat = float(input("  终点纬度 (°N): ").strip())
        GOAL = (goal_lon, goal_lat)
    except:
        print("输入错误，使用默认终点（青岛）")
        GOAL = (120.60, 35.88)
    
    # 自动判断主要航行方向
    DIRECTION = determine_main_direction(START, GOAL)
    
    # 计算实际航行距离（海里）
    distance_m = geod.inv(START[0], START[1], GOAL[0], GOAL[1])[2]
    DISTANCE_NM = meters_to_nautical_miles(distance_m)
    
    # 固定海图范围（大连-青岛区域）
    EXTENT = [119.5, 124.5, 35.5, 39.5]
    print(f"✓ 海图范围（固定）: [{EXTENT[0]:.2f}, {EXTENT[1]:.2f}, {EXTENT[2]:.2f}, {EXTENT[3]:.2f}]")
    
    # 最小安全水深
    try:
        depth_input = input(f"\n请输入最小安全水深（米，默认{MIN_SAFE_DEPTH}m）: ").strip()
        if depth_input:
            MIN_SAFE_DEPTH = float(depth_input)
    except:
        pass
    
    # 岸岛最小距离
    try:
        shore_input = input(f"请输入岸岛最小距离（海里，默认{MIN_SHORE_DISTANCE}NM）: ").strip()
        if shore_input:
            MIN_SHORE_DISTANCE = float(shore_input)
    except:
        pass
    
    direction_cn = {'north': '北', 'south': '南', 'east': '东', 'west': '西'}
    print(f"\n✓ 起点: ({START[0]:.2f}°E, {START[1]:.2f}°N)")
    print(f"✓ 终点: ({GOAL[0]:.2f}°E, {GOAL[1]:.2f}°N)")
    print(f"✓ 主要方向: 向{direction_cn[DIRECTION]}")
    print(f"✓ 直线距离: {DISTANCE_NM:.1f}海里")
    print(f"✓ 海图范围: [{EXTENT[0]:.2f}, {EXTENT[1]:.2f}, {EXTENT[2]:.2f}, {EXTENT[3]:.2f}]")
    print(f"✓ 最小安全水深: {MIN_SAFE_DEPTH}m")
    print(f"✓ 岸岛最小距离: {MIN_SHORE_DISTANCE}海里")

def get_coastal_mode_params():
    """获取沿岸航行模式的参数"""
    global START, GOAL, EXTENT, MIN_SAFE_DEPTH, MIN_SHORE_DISTANCE
    global IDEAL_SHORE_DISTANCE, MAX_SHORE_DISTANCE
    
    print("\n" + "-"*60)
    print("沿岸航行模式 - 参数设置")
    print("-"*60)
    print("💡 在保证安全的前提下，尽可能靠近海岸航行")
    
    # 起点
    suggested_start = get_next_segment_start()
    if suggested_start:
        print(f"\n💡 建议起点（上一段终点）: ({suggested_start[0]:.4f}°E, {suggested_start[1]:.4f}°N)")
        use_suggested = input("是否使用建议起点？(y/n，回车默认y): ").strip().lower()
        if use_suggested in ['', 'y', 'yes', '是']:
            START = suggested_start
            print(f"✓ 已设置起点: ({START[0]:.4f}°E, {START[1]:.4f}°N)")
        else:
            print("\n请输入起点坐标：")
            try:
                start_lon = float(input("  起点经度 (°E): ").strip())
                start_lat = float(input("  起点纬度 (°N): ").strip())
                START = (start_lon, start_lat)
            except:
                print("输入错误，使用默认起点（大连）")
                START = (121.75, 38.86)
    else:
        print("\n请输入起点坐标：")
        try:
            start_lon = float(input("  起点经度 (°E): ").strip())
            start_lat = float(input("  起点纬度 (°N): ").strip())
            START = (start_lon, start_lat)
        except:
            print("输入错误，使用默认起点（大连）")
            START = (121.75, 38.86)
    
    # 终点
    print("\n请输入终点坐标：")
    try:
        goal_lon = float(input("  终点经度 (°E): ").strip())
        goal_lat = float(input("  终点纬度 (°N): ").strip())
        GOAL = (goal_lon, goal_lat)
    except:
        print("输入错误，使用默认终点（青岛）")
        GOAL =(120.60, 35.88)
    
    # 固定海图范围（大连-青岛区域）
    EXTENT = [119.5, 124.5, 35.5, 39.5]
    print(f"✓ 海图范围（固定）: [{EXTENT[0]:.2f}, {EXTENT[1]:.2f}, {EXTENT[2]:.2f}, {EXTENT[3]:.2f}]")
    
    # 沿岸航行特有参数
    print("\n沿岸航行参数设置：")
    print(f"说明：系统会优先在{MIN_SHORE_DISTANCE}-{IDEAL_SHORE_DISTANCE}海里的理想区域内航行")
    
    # 最小安全水深
    try:
        depth_input = input(f"\n请输入最小安全水深（米，默认{MIN_SAFE_DEPTH}m）: ").strip()
        if depth_input:
            MIN_SAFE_DEPTH = float(depth_input)
    except:
        pass
    
    # 最小安全距离
    try:
        min_input = input(f"请输入最小安全距离（海里，默认{MIN_SHORE_DISTANCE}NM）: ").strip()
        if min_input:
            MIN_SHORE_DISTANCE = float(min_input)
    except:
        pass
    
    # 理想离岸距离
    try:
        ideal_input = input(f"请输入理想离岸距离（海里，默认{IDEAL_SHORE_DISTANCE}NM）: ").strip()
        if ideal_input:
            IDEAL_SHORE_DISTANCE = float(ideal_input)
    except:
        pass
    
    # 最大偏离距离
    try:
        max_input = input(f"请输入最大偏离距离（海里，默认{MAX_SHORE_DISTANCE}NM）: ").strip()
        if max_input:
            MAX_SHORE_DISTANCE = float(max_input)
    except:
        pass
    
    print(f"\n✓ 起点: ({START[0]:.2f}°E, {START[1]:.2f}°N)")
    print(f"✓ 终点: ({GOAL[0]:.2f}°E, {GOAL[1]:.2f}°N)")
    print(f"✓ 海图范围: [{EXTENT[0]:.2f}, {EXTENT[1]:.2f}, {EXTENT[2]:.2f}, {EXTENT[3]:.2f}]")
    print(f"✓ 最小安全水深: {MIN_SAFE_DEPTH}m")
    print(f"✓ 最小安全距离: {MIN_SHORE_DISTANCE}海里")
    print(f"✓ 理想离岸距离: {IDEAL_SHORE_DISTANCE}海里")
    print(f"✓ 最大偏离距离: {MAX_SHORE_DISTANCE}海里")

def calculate_line_endpoint(start, direction, distance_nm):
    """根据起点、方向和距离计算终点"""
    distance_m = nautical_miles_to_meters(distance_nm)
    
    if direction == 'north':
        lon, lat = start
        lon_end, lat_end, _ = geod.fwd(lon, lat, 0, distance_m)
        return (lon, lat_end)
    elif direction == 'south':
        lon, lat = start
        lon_end, lat_end, _ = geod.fwd(lon, lat, 180, distance_m)
        return (lon, lat_end)
    elif direction == 'east':
        lon, lat = start
        lon_end, lat_end, _ = geod.fwd(lon, lat, 90, distance_m)
        return (lon_end, lat)
    elif direction == 'west':
        lon, lat = start
        lon_end, lat_end, _ = geod.fwd(lon, lat, 270, distance_m)
        return (lon_end, lat)

# A* 设置
REQUESTED_DIRECTIONS = 128   # 现在请求 128 个角度
MAX_EXPAND = 20000           # 节点扩展上限防爆
# ----------------------------------------------------

geod = Geod(ellps="WGS84")

# 中文显示设置
plt.rcParams['font.sans-serif'] = ['SimHei', 'Microsoft YaHei', 'Arial Unicode MS', 'DejaVu Sans']
plt.rcParams['axes.unicode_minus'] = False

# -------------------- 工具函数 --------------------
def lon360(lon):
    return lon if lon >= 0 else lon + 360

def lon180(lon):
    return lon if lon <= 180 else lon - 360

# -------------------- 网格与海陆掩膜 --------------------
def create_grid(extent, lon_step, lat_step):
    lon_min, lon_max, lat_min, lat_max = extent
    lons = np.arange(lon_min, lon_max + 1e-9, lon_step)
    lats = np.arange(lat_min, lat_max + 1e-9, lat_step)
    grid_lon, grid_lat = np.meshgrid(lons, lats)
    return grid_lon, grid_lat

def nautical_miles_to_meters(nm):
    """将海里转换为米"""
    return nm * 1852

def meters_to_nautical_miles(m):
    """将米转换为海里"""
    return m / 1852

def determine_main_direction(start, goal):
    """
    根据起点和终点坐标自动判断主要航行方向
    优先判断经向（南北）还是纬向（东西）
    """
    start_lon, start_lat = start
    goal_lon, goal_lat = goal
    
    # 计算经度差和纬度差
    delta_lon = abs(goal_lon - start_lon)
    delta_lat = abs(goal_lat - start_lat)
    
    # 判断主要方向是南北还是东西
    if delta_lat >= delta_lon:
        # 主要是南北方向
        if goal_lat > start_lat:
            return 'north'
        else:
            return 'south'
    else:
        # 主要是东西方向
        if goal_lon > start_lon:
            return 'east'
        else:
            return 'west'

def load_geojson_efficiently(file_path, extent=None):
    """高效加载GeoJSON，支持范围过滤"""
    try:
        gdf = gpd.read_file(file_path)
        if extent:
            lon_min, lon_max, lat_min, lat_max = extent
            bounds_filter = (
                (gdf.bounds.minx <= lon_max) &
                (gdf.bounds.maxx >= lon_min) &
                (gdf.bounds.miny <= lat_max) &
                (gdf.bounds.maxy >= lat_min)
            )
            gdf = gdf[bounds_filter]
        return gdf
    except Exception as e:
        print(f"加载 {file_path} 失败: {e}")
        return None

def build_depth_grid(grid_lon, grid_lat, is_land, depcnt_gdf, soundg_gdf=None):
    """
    构建水深栅格：
    - 陆地赋值 LAND_ELEVATION 米
    - 海面点基于等深线和水深点的综合插值（优先使用水深点SOUNDG，补充使用等深线DEPCNT）
    - 使用反距离加权插值获得更平滑的水深分布
    """
    n_rows, n_cols = grid_lon.shape
    depth_grid = np.zeros((n_rows, n_cols))

    # 陆地赋值
    depth_grid[is_land] = LAND_ELEVATION

    # 提取所有深度采样点与深度值
    depth_points = []
    depth_values = []
    soundg_count = 0  # 记录水深点数量
    
    # 1. 首先从 SOUNDG（水深点）提取数据 - 这是最准确的水深数据
    if soundg_gdf is not None and len(soundg_gdf) > 0:
        print("  - 正在提取水深点数据(SOUNDG)...")
        for _, row in soundg_gdf.iterrows():
            # SOUNDG 的深度值通常在 DEPTH 或 properties 中
            props = row.get('properties', {}) if hasattr(row, 'get') else {}
            d = props.get('DEPTH', None)
            if d is None:
                d = row.get('DEPTH', None)
            
            if d is None:
                continue
            
            try:
                d = abs(float(d))
            except Exception:
                continue
            
            geom = row.geometry
            if geom is None:
                continue
                
            if geom.geom_type == 'Point':
                lon, lat = geom.x, geom.y
                depth_points.append([lon, lat])
                depth_values.append(d)
                soundg_count += 1
            elif geom.geom_type == 'MultiPoint':
                for point in geom.geoms:
                    lon, lat = point.x, point.y
                    depth_points.append([lon, lat])
                    depth_values.append(d)
                    soundg_count += 1
        
        print(f"    ✓ 提取了 {soundg_count} 个水深点")
    
    # 2. 从等深线（DEPCNT）提取采样点作为补充
    if depcnt_gdf is not None and len(depcnt_gdf) > 0:
        print("  - 正在提取等深线数据(DEPCNT)...")
        depcnt_count = 0
        for _, row in depcnt_gdf.iterrows():
            d = row.get('VALDCO', None)
            if d is None:
                continue
            try:
                d = abs(float(d))
            except Exception:
                continue
            geom = row.geometry
            if geom is None:
                continue
            
            # 对等深线进行采样（每隔一定间隔取点，避免数据过多）
            sample_interval = 5  # 每5个点取1个
            
            if geom.geom_type == 'LineString':
                coords = list(geom.coords)
                for idx, (lon, lat) in enumerate(coords):
                    if idx % sample_interval == 0:
                        depth_points.append([lon, lat])
                        depth_values.append(d)
                        depcnt_count += 1
            elif geom.geom_type == 'MultiLineString':
                for line in geom.geoms:
                    coords = list(line.coords)
                    for idx, (lon, lat) in enumerate(coords):
                        if idx % sample_interval == 0:
                            depth_points.append([lon, lat])
                            depth_values.append(d)
                            depcnt_count += 1
        
        print(f"    ✓ 从等深线采样了 {depcnt_count} 个点")
    
    # 如果没有任何深度数据，使用保守估计
    if not depth_points:
        print("  ⚠️ 未找到深度数据，使用默认安全水深")
        depth_grid[~is_land] = max(MIN_SAFE_DEPTH + 10.0, 30.0)
        return depth_grid

    depth_points = np.array(depth_points)
    depth_values = np.array(depth_values)
    print(f"  - 总共 {len(depth_points)} 个深度采样点用于插值")

    # 分离水深点(SOUNDG)和等深线点(DEPCNT)的索引
    # 前soundg_count个是SOUNDG数据，后面的是DEPCNT数据
    if soundg_count > 0:
        soundg_points = depth_points[:soundg_count]
        soundg_values = depth_values[:soundg_count]
        depcnt_points = depth_points[soundg_count:]
        depcnt_values = depth_values[soundg_count:]
    else:
        soundg_points = np.array([])
        soundg_values = np.array([])
        depcnt_points = depth_points
        depcnt_values = depth_values
    
    print(f"  - 用于插值的水深点(SOUNDG): {len(soundg_values)}")
    print(f"  - 用于插值的等深线点(DEPCNT): {len(depcnt_values)}")
    
    # 对海面格点进行改进的插值
    print("  - 正在进行水深插值（最近2个水深点 + 最近1条等深线）...")
    sea_mask = ~is_land
    sea_indices = np.where(sea_mask)
    sea_coords = np.column_stack([grid_lon[sea_indices].flatten(), grid_lat[sea_indices].flatten()])

    # 为了控制内存，分块计算距离
    block_size = 2000
    total_blocks = (len(sea_coords) + block_size - 1) // block_size
    
    for block_idx, start_idx_block in enumerate(range(0, len(sea_coords), block_size)):
        if block_idx % 5 == 0:
            print(f"    插值进度: {block_idx + 1}/{total_blocks} 块")
        
        end_idx_block = min(start_idx_block + block_size, len(sea_coords))
        block = sea_coords[start_idx_block:end_idx_block]
        
        for bi, (gi, gj) in enumerate(zip(sea_indices[0][start_idx_block:end_idx_block],
                                          sea_indices[1][start_idx_block:end_idx_block])):
            current_point = block[bi:bi+1]
            depth_sources = []
            weights_list = []
            
            # 1. 找最近的2个水深点（SOUNDG）
            if len(soundg_points) > 0:
                distances_soundg = cdist(current_point, soundg_points)[0]
                # 取最近的2个水深点
                k_soundg = min(2, len(soundg_points))
                nearest_soundg_idx = np.argsort(distances_soundg)[:k_soundg]
                
                for idx in nearest_soundg_idx:
                    dist = distances_soundg[idx]
                    depth = soundg_values[idx]
                    # 水深点权重更高（距离权重 × 2）
                    weight = 2.0 / max(dist ** 2, 1e-10)
                    depth_sources.append(depth)
                    weights_list.append(weight)
            
            # 2. 找最近的1条等深线的最近点（DEPCNT）
            if len(depcnt_points) > 0:
                distances_depcnt = cdist(current_point, depcnt_points)[0]
                # 找到最近的等深线点
                nearest_depcnt_idx = np.argmin(distances_depcnt)
                dist = distances_depcnt[nearest_depcnt_idx]
                depth = depcnt_values[nearest_depcnt_idx]
                # 等深线权重正常
                weight = 1.0 / max(dist ** 2, 1e-10)
                depth_sources.append(depth)
                weights_list.append(weight)
            
            # 3. 如果没有足够的数据源，使用所有可用点
            if len(depth_sources) == 0:
                # 使用所有深度点
                distances_all = cdist(current_point, depth_points)[0]
                k_all = min(5, len(depth_points))
                nearest_all_idx = np.argsort(distances_all)[:k_all]
                
                for idx in nearest_all_idx:
                    dist = distances_all[idx]
                    depth = depth_values[idx]
                    weight = 1.0 / max(dist ** 2, 1e-10)
                    depth_sources.append(depth)
                    weights_list.append(weight)
            
            # 4. 计算加权平均水深
            if len(depth_sources) > 0:
                depth_sources = np.array(depth_sources)
                weights_list = np.array(weights_list)
                
                # 归一化权重
                weights_list = weights_list / np.sum(weights_list)
                
                # 加权平均
                interpolated_depth = np.sum(weights_list * depth_sources)
                
                # 为安全起见，也考虑最小深度（保守估计）
                min_depth = np.min(depth_sources)
                
                # 70% 插值结果 + 30% 最小深度
                depth_grid[gi, gj] = 0.7 * interpolated_depth + 0.3 * min_depth
            else:
                # 兜底：使用默认安全深度
                depth_grid[gi, gj] = max(MIN_SAFE_DEPTH + 10.0, 30.0)

    print("  ✓ 水深插值完成（基于最近2个水深点 + 1条等深线）")
    return depth_grid

def calculate_shore_distances(grid_lon, grid_lat, is_land):
    """
    计算每个海面格点到最近陆地的距离（米）
    返回 distance_to_shore 数组，陆地点为0，海面点为到最近陆地的距离
    使用优化算法：只考虑海岸线格点（与海水相邻的陆地格点）
    """
    n_rows, n_cols = grid_lon.shape
    distance_to_shore = np.zeros((n_rows, n_cols))
    
    # 找到海岸线格点（与海水相邻的陆地格点）
    coastline_points = []
    print("正在识别海岸线格点...")
    
    for i in range(n_rows):
        for j in range(n_cols):
            if is_land[i, j]:
                # 检查是否有相邻的海水格点
                is_coastline = False
                for di in [-1, 0, 1]:
                    for dj in [-1, 0, 1]:
                        if di == 0 and dj == 0:
                            continue
                        ni, nj = i + di, j + dj
                        if 0 <= ni < n_rows and 0 <= nj < n_cols:
                            if not is_land[ni, nj]:  # 相邻位置是海水
                                is_coastline = True
                                break
                    if is_coastline:
                        break
                if is_coastline:
                    coastline_points.append((i, j))
    
    print(f"识别到海岸线格点数: {len(coastline_points)} (总陆地格点: {np.sum(is_land)})")
    
    # 对每个格点，计算到最近海岸线的距离
    total_points = n_rows * n_cols
    processed = 0
    
    for i in range(n_rows):
        for j in range(n_cols):
            processed += 1
            if processed % 1000 == 0:
                print(f"距离计算进度: {processed}/{total_points} ({processed/total_points*100:.1f}%)")
                
            if is_land[i, j]:
                distance_to_shore[i, j] = 0  # 陆地点距离为0
            else:
                # 海面点：计算到最近海岸线的距离
                min_dist = float('inf')
                current_lon = grid_lon[i, j]
                current_lat = grid_lat[i, j]
                
                for coast_i, coast_j in coastline_points:
                    coast_lon = grid_lon[coast_i, coast_j]
                    coast_lat = grid_lat[coast_i, coast_j]
                    dist = geod_distance(current_lon, current_lat, coast_lon, coast_lat)
                    min_dist = min(min_dist, dist)
                
                distance_to_shore[i, j] = min_dist
    
    print("海岸线距离计算完成")
    return distance_to_shore

# -------------------- 水深与综合安全检查 --------------------
def ensure_sea_and_safe(idx, is_land, depth_grid, min_safe_depth):
    """若在陆地或水深不足，向外扩散找最近安全海点"""
    n_rows, n_cols = is_land.shape
    i0, j0 = idx
    if not is_land[i0, j0] and depth_grid[i0, j0] >= min_safe_depth:
        return (i0, j0)
    max_rad = max(n_rows, n_cols)
    for r in range(1, max_rad):
        for di in range(-r, r+1):
            for dj in range(-r, r+1):
                ii, jj = i0 + di, j0 + dj
                if 0 <= ii < n_rows and 0 <= jj < n_cols \
                   and not is_land[ii, jj] and depth_grid[ii, jj] >= min_safe_depth:
                    return (ii, jj)
    return None

def segment_depth_safety_check(ci, cj, ni, nj, is_land, depth_grid, min_safe_depth):
    """
    检查从 (ci,cj) 到 (ni,nj) 的直线段是否：
    - 不穿越陆地（基于离散采样）
    - 整段水深均 >= 最小安全水深
    """
    # 先做陆地连通检查
    if not segment_is_clear(ci, cj, ni, nj, is_land):
        return False
    di = ni - ci
    dj = nj - cj
    steps = max(abs(di), abs(dj))
    if steps <= 1:
        return depth_grid[ni, nj] >= min_safe_depth and (not is_land[ni, nj])
    for s in range(1, steps+1):
        t = s / steps
        ii = int(round(ci + di * t))
        jj = int(round(cj + dj * t))
        if ii < 0 or jj < 0 or ii >= depth_grid.shape[0] or jj >= depth_grid.shape[1]:
            return False
        if is_land[ii, jj]:
            return False
        if depth_grid[ii, jj] < min_safe_depth:
            return False
    return True

def build_land_mask(grid_lon, grid_lat, resolution='50m'):
    """
    返回 is_land 布尔数组（True = 陆地）
    使用 cartopy 的 natural earth geometry + shapely.prepared 加速 contains 判定。
    """
    land_feature = cfeature.NaturalEarthFeature('physical', 'land', resolution)
    land_geoms = list(land_feature.geometries())
    prepared = [(prep(g), g.bounds) for g in land_geoms]

    n_rows, n_cols = grid_lon.shape
    is_land = np.zeros((n_rows, n_cols), dtype=bool)

    # 遍历网格：先 bbox 筛，再 prepared.contains
    for i in range(n_rows):
        for j in range(n_cols):
            lon = grid_lon[i, j]
            lat = grid_lat[i, j]
            lon_t = lon180(lon)  # -180..180 for shapely
            p = Point(lon_t, lat)
            # check bounding boxes first
            for prepgeom, bounds in prepared:
                minx, miny, maxx, maxy = bounds
                # small margin to avoid boundary misses
                if lon_t < (minx - 0.1) or lon_t > (maxx + 0.1) or lat < (miny - 0.1) or lat > (maxy + 0.1):
                    continue
                if prepgeom.contains(p):
                    is_land[i, j] = True
                    break
    return is_land

# -------------------- 邻居偏移（整数栅格，多角度） --------------------
def make_grid_neighbors(requested_dirs=128, scale=20):
    """
    生成整数偏移 (di, dj) 列表，用于在栅格上近似 requested_dirs 个角度。
    方法：
      - angles = linspace(0,360,requested_dirs)
      - 对每个角度计算 di_f=sin, dj_f=cos，放大 scale 倍后 round -> 整数
      - 用 gcd 归约 (di,dj) 到最小整数比
      - 去重并返回
    scale 控制向量长度放大倍数（越大可产生更多不同整数对，但会产生更大步长）
    注意：生成的偏移可以包含长步（|di|或|dj|>1），在 A* 扩展时必须检查中间格点是否被障碍阻挡。
    """
    angles = np.linspace(0, 360, requested_dirs, endpoint=False)
    offsets = []
    for a in angles:
        di_f = np.sin(np.radians(a))
        dj_f = np.cos(np.radians(a))
        # scale & round to integer
        di = int(round(di_f * scale))
        dj = int(round(dj_f * scale))
        if di == 0 and dj == 0:
            continue
        # reduce by gcd
        g = gcd(abs(di), abs(dj))
        if g != 0:
            di_r = di // g
            dj_r = dj // g
        else:
            di_r, dj_r = di, dj
        offsets.append((di_r, dj_r))
    # de-duplicate while preserving order
    uniq = []
    seen = set()
    for o in offsets:
        if o not in seen:
            seen.add(o)
            uniq.append(o)
    return uniq

def calculate_coastal_cost(distance_to_shore_m, base_distance):
    """
    计算沿岸航行的代价
    
    参数:
        distance_to_shore_m: 到海岸的距离（米）
        base_distance: 基础移动距离（米）
    
    返回:
        total_cost: 总代价
    
    代价策略:
        - [0, MIN_SHORE_DISTANCE): 禁止区域，返回无穷大
        - [MIN_SHORE_DISTANCE, IDEAL_SHORE_DISTANCE]: 理想区域，代价最低 (0.5-0.7倍)
        - (IDEAL_SHORE_DISTANCE, MAX_SHORE_DISTANCE]: 可接受区域，线性增加 (0.7-1.2倍)
        - (MAX_SHORE_DISTANCE, ∞): 远离海岸，大幅惩罚 (1.2+倍)
    """
    shore_nm = meters_to_nautical_miles(distance_to_shore_m)
    
    # 1. 禁止区域（< 最小安全距离）
    if shore_nm < MIN_SHORE_DISTANCE:
        return float('inf')  # 拒绝，太靠近海岸
    
    # 2. 理想区域（最小安全距离 ~ 理想距离）
    if MIN_SHORE_DISTANCE <= shore_nm <= IDEAL_SHORE_DISTANCE:
        # 越接近理想距离，代价越低
        # 从 0.7 降到 0.5
        t = (shore_nm - MIN_SHORE_DISTANCE) / (IDEAL_SHORE_DISTANCE - MIN_SHORE_DISTANCE)
        cost_factor = 0.7 - 0.2 * t
        return base_distance * cost_factor
    
    # 3. 可接受区域（理想距离 ~ 最大距离）
    elif IDEAL_SHORE_DISTANCE < shore_nm <= MAX_SHORE_DISTANCE:
        # 线性增加惩罚
        # 从 0.7 增加到 1.2
        t = (shore_nm - IDEAL_SHORE_DISTANCE) / (MAX_SHORE_DISTANCE - IDEAL_SHORE_DISTANCE)
        cost_factor = 0.7 + 0.5 * t
        return base_distance * cost_factor
    
    # 4. 远离海岸区域（> 最大距离）
    else:
        # 大幅惩罚，随距离增加
        excess = shore_nm - MAX_SHORE_DISTANCE
        cost_factor = 1.2 + excess * 0.3  # 每海里增加0.3倍惩罚
        return base_distance * cost_factor

def make_line_neighbors(direction):
    """生成沿线航行的邻居偏移（主方向+微调方向）"""
    if direction == 'north':
        # 主方向：向上，允许左右微调
        return [(1, 0), (1, -1), (1, 1), (0, -1), (0, 1)]
    elif direction == 'south':
        # 主方向：向下，允许左右微调
        return [(-1, 0), (-1, -1), (-1, 1), (0, -1), (0, 1)]
    elif direction == 'east':
        # 主方向：向右，允许上下微调
        return [(0, 1), (-1, 1), (1, 1), (-1, 0), (1, 0)]
    elif direction == 'west':
        # 主方向：向左，允许上下微调
        return [(0, -1), (-1, -1), (1, -1), (-1, 0), (1, 0)]

# -------------------- 最近格点 & 海点确保 --------------------
def nearest_index(grid_lon, grid_lat, lon_pt, lat_pt):
    """返回最近格点索引 (i,j)"""
    lon_pt360 = lon360(lon_pt)
    dist = ((grid_lon - lon_pt360)**2 + (grid_lat - lat_pt)**2)
    return np.unravel_index(np.argmin(dist), dist.shape)

def ensure_sea(idx, is_land):
    """若在陆地上，向外扩散找最近海点（BFS式）"""
    n_rows, n_cols = is_land.shape
    i0, j0 = idx
    if not is_land[i0, j0]:
        return (i0, j0)
    max_rad = max(n_rows, n_cols)
    for r in range(1, max_rad):
        for di in range(-r, r+1):
            for dj in range(-r, r+1):
                ii, jj = i0 + di, j0 + dj
                if 0 <= ii < n_rows and 0 <= jj < n_cols and not is_land[ii, jj]:
                    return (ii, jj)
    return None

# -------------------- 启发与代价（球面距离） --------------------
def geod_distance(lon1, lat1, lon2, lat2):
    """返回两点大圆距离（米）"""
    _, _, d = geod.inv(lon180(lon1), lat1, lon180(lon2), lat2)
    return d

def heuristic_grid(i, j, goal_idx, grid_lon, grid_lat):
    gi, gj = goal_idx
    return geod_distance(grid_lon[i, j], grid_lat[i, j], grid_lon[gi, gj], grid_lat[gi, gj])

# -------------------- 辅助：线段经过格点的连通检查 --------------------
def segment_is_clear(ci, cj, ni, nj, is_land):
    """
    检查从格点 (ci,cj) 到 (ni,nj) 的离散直线是否经过陆地。
    方法：按 steps = max(|di|,|dj|) 等分直线，采样每一步的位置并映射到最近格点检查 is_land。
    返回 True 表示中间所有采样点都是海（可通行）。
    """
    di = ni - ci
    dj = nj - cj
    steps = max(abs(di), abs(dj))
    if steps <= 1:
        # 邻接格，直接检查目标格即可（调用处一般已检查目标格为海）
        return not is_land[ni, nj]
    # 逐步插值（包含终点，不包含起点）
    for s in range(1, steps+1):
        t = s / steps
        ii_f = ci + di * t
        jj_f = cj + dj * t
        ii = int(round(ii_f))
        jj = int(round(jj_f))
        # bounds check
        if ii < 0 or jj < 0 or ii >= is_land.shape[0] or jj >= is_land.shape[1]:
            return False
        if is_land[ii, jj]:
            return False
    return True

def segment_shore_distance_check(ci, cj, ni, nj, grid_lon, grid_lat, distance_to_shore, 
                                min_shore_distance_m, start_idx, goal_idx, port_approach_distance_m):
    """
    检查从格点 (ci,cj) 到 (ni,nj) 的离散直线上所有点是否满足岸线距离约束。
    除了起点终点附近的靠港宽裕区域外，航线上所有点都必须满足最小岸线距离要求。
    返回 True 表示整个线段都满足安全距离要求。
    """
    di = ni - ci
    dj = nj - cj
    steps = max(abs(di), abs(dj))
    if steps <= 1:
        # 邻接格，检查目标格是否满足距离约束
        neighbor_idx = (ni, nj)
        if not is_in_port_approach_zone(neighbor_idx, start_idx, goal_idx, grid_lon, grid_lat, port_approach_distance_m):
            return distance_to_shore[ni, nj] >= min_shore_distance_m
        return True
    
    # 逐步检查线段上每个点的岸线距离
    for s in range(1, steps+1):
        t = s / steps
        ii_f = ci + di * t
        jj_f = cj + dj * t
        ii = int(round(ii_f))
        jj = int(round(jj_f))
        # bounds check
        if ii < 0 or jj < 0 or ii >= distance_to_shore.shape[0] or jj >= distance_to_shore.shape[1]:
            return False
        
        # 检查该点是否在靠港宽裕区域内
        point_idx = (ii, jj)
        if not is_in_port_approach_zone(point_idx, start_idx, goal_idx, grid_lon, grid_lat, port_approach_distance_m):
            # 不在靠港区域，必须满足最小岸线距离
            if distance_to_shore[ii, jj] < min_shore_distance_m:
                return False
    return True

def segment_is_clear_enhanced(ci, cj, ni, nj, is_land, grid_lon, grid_lat, distance_to_shore, 
                            min_shore_distance_m, start_idx, goal_idx, port_approach_distance_m):
    """
    增强的线段清晰度检查：同时检查陆地阻挡和岸线距离约束。
    确保从分点到分点的整个航线段都满足安全要求。
    """
    # 首先检查是否有陆地阻挡
    if not segment_is_clear(ci, cj, ni, nj, is_land):
        return False
    
    # 然后检查整个线段是否满足岸线距离约束
    return segment_shore_distance_check(ci, cj, ni, nj, grid_lon, grid_lat, distance_to_shore, 
                                      min_shore_distance_m, start_idx, goal_idx, port_approach_distance_m)

def is_in_port_approach_zone(idx, start_idx, goal_idx, grid_lon, grid_lat, port_approach_distance_m):
    """
    检查格点是否在靠港宽裕距离范围内（起点或终点附近）
    在此范围内的点不受岸线最小距离限制
    """
    i, j = idx
    current_lon, current_lat = grid_lon[i, j], grid_lat[i, j]
    
    # 检查是否在起点附近
    start_i, start_j = start_idx
    start_lon, start_lat = grid_lon[start_i, start_j], grid_lat[start_i, start_j]
    dist_to_start = geod_distance(current_lon, current_lat, start_lon, start_lat)
    if dist_to_start <= port_approach_distance_m:
        return True
    
    # 检查是否在终点附近
    goal_i, goal_j = goal_idx
    goal_lon, goal_lat = grid_lon[goal_i, goal_j], grid_lat[goal_i, goal_j]
    dist_to_goal = geod_distance(current_lon, current_lat, goal_lon, goal_lat)
    if dist_to_goal <= port_approach_distance_m:
        return True
    
    return False

# -------------------- 样条插值路径平滑 --------------------
def detect_turning_points(path_idx, grid_lon, grid_lat, angle_threshold=5.0):
    """
    检测航线中的转向点
    
    参数:
        path_idx: A*路径索引列表 [(i,j), ...]
        grid_lon, grid_lat: 网格经纬度数组
        angle_threshold: 转向角度阈值（度）
    
    返回:
        turning_indices: 转向点在path_idx中的索引列表
        turning_angles: 对应的转向角度列表（度）
    """
    if not path_idx or len(path_idx) < 3:
        return [], []
    
    turning_indices = []
    turning_angles = []
    
    for k in range(1, len(path_idx) - 1):
        i0, j0 = path_idx[k-1]
        i1, j1 = path_idx[k]
        i2, j2 = path_idx[k+1]
        
        lon0, lat0 = grid_lon[i0, j0], grid_lat[i0, j0]
        lon1, lat1 = grid_lon[i1, j1], grid_lat[i1, j1]
        lon2, lat2 = grid_lon[i2, j2], grid_lat[i2, j2]
        
        # 计算前后两段的方位角
        az1, _, _ = geod.inv(lon0, lat0, lon1, lat1)
        az2, _, _ = geod.inv(lon1, lat1, lon2, lat2)
        
        # 计算角度变化（处理-180到180的循环）
        angle_change = abs(az2 - az1)
        if angle_change > 180:
            angle_change = 360 - angle_change
        
        # 如果超过阈值，记录为转向点
        if angle_change > angle_threshold:
            turning_indices.append(k)
            turning_angles.append(angle_change)
    
    return turning_indices, turning_angles

def generate_waypoints(path_idx, grid_lon, grid_lat, turning_indices=None):
    """
    生成航路点信息（仅包含起点、转向点、终点）
    
    参数:
        path_idx: A*路径索引列表 [(i,j), ...]
        grid_lon, grid_lat: 网格经纬度数组
        turning_indices: 转向点索引列表（可选）
    
    返回:
        waypoints: 航路点列表，每个航路点包含：
            {
                'index': 在path_idx中的索引
                'type': 'start'/'turning'/'end'
                'lon': 经度
                'lat': 纬度
                'bearing': 航向（度，0-360）
                'distance': 从起点到此点的航程（海里）
                'remaining': 到终点的剩余航程（海里）
            }
    """
    if not path_idx or len(path_idx) < 2:
        return []
    
    waypoints = []
    turning_set = set(turning_indices) if turning_indices else set()
    
    # 计算总航程
    total_distance = 0
    segment_distances = [0]  # 每个节点到起点的累计距离
    
    for k in range(len(path_idx) - 1):
        i1, j1 = path_idx[k]
        i2, j2 = path_idx[k + 1]
        lon1, lat1 = grid_lon[i1, j1], grid_lat[i1, j1]
        lon2, lat2 = grid_lon[i2, j2], grid_lat[i2, j2]
        dist = geod_distance(lon1, lat1, lon2, lat2)
        total_distance += dist
        segment_distances.append(total_distance)
    
    # 生成航路点（仅包含起点、转向点、终点）
    for k in range(len(path_idx)):
        i, j = path_idx[k]
        lon, lat = grid_lon[i, j], grid_lat[i, j]
        
        # 确定航路点类型
        if k == 0:
            wp_type = 'start'
            include = True
        elif k == len(path_idx) - 1:
            wp_type = 'end'
            include = True
        elif k in turning_set:
            wp_type = 'turning'
            include = True
        else:
            include = False
        
        if not include:
            continue
        
        # 计算航向（到下一个点的方位角）
        if k < len(path_idx) - 1:
            i_next, j_next = path_idx[k + 1]
            lon_next, lat_next = grid_lon[i_next, j_next], grid_lat[i_next, j_next]
            bearing, _, _ = geod.inv(lon, lat, lon_next, lat_next)
            # 转换为0-360度
            if bearing < 0:
                bearing += 360
        else:
            # 终点使用前一段的航向
            if k > 0:
                i_prev, j_prev = path_idx[k - 1]
                lon_prev, lat_prev = grid_lon[i_prev, j_prev], grid_lat[i_prev, j_prev]
                bearing, _, _ = geod.inv(lon_prev, lat_prev, lon, lat)
                if bearing < 0:
                    bearing += 360
            else:
                bearing = 0
        
        # 航程和剩余航程
        distance_nm = meters_to_nautical_miles(segment_distances[k])
        remaining_nm = meters_to_nautical_miles(total_distance - segment_distances[k])
        
        waypoint = {
            'index': k,
            'type': wp_type,
            'lon': lon,
            'lat': lat,
            'bearing': bearing,
            'distance': distance_nm,
            'remaining': remaining_nm
        }
        waypoints.append(waypoint)
    
    return waypoints

def print_waypoints_table(waypoints):
    """
    以表格形式打印航路点信息
    
    参数:
        waypoints: 航路点列表
    """
    if not waypoints:
        return
    
    print("\n" + "="*90)
    print("航路点设计表")
    print("="*90)
    
    # 表头
    type_cn = {
        'start': '起点',
        'turning': '转向点',
        'end': '终点'
    }
    
    print(f"{'序号':<6} {'类型':<10} {'经度(°E)':<12} {'纬度(°N)':<12} {'航向(°)':<10} {'航程(NM)':<12} {'剩余(NM)':<12}")
    print("-" * 90)
    
    # 数据行
    for idx, wp in enumerate(waypoints, 1):
        wp_type = type_cn.get(wp['type'], wp['type'])
        
        print(f"{idx:<6} {wp_type:<10} {wp['lon']:>11.4f} {wp['lat']:>11.4f} "
              f"{wp['bearing']:>9.1f} {wp['distance']:>11.1f} {wp['remaining']:>11.1f}")
    
    print("="*90)
    print(f"总计航路点: {len(waypoints)} 个")
    
    # 统计
    type_counts = {}
    for wp in waypoints:
        wp_type = type_cn.get(wp['type'], wp['type'])
        type_counts[wp_type] = type_counts.get(wp_type, 0) + 1
    
    print(f"其中: ", end="")
    print(", ".join([f"{t} {c}个" for t, c in type_counts.items()]))
    print("="*90)

def smooth_path_spline(path_idx, grid_lon, grid_lat, smoothness=0, points_multiplier=10):
    """
    样条插值平滑航线（基于用户提供的示例）
    
    参数:
        path_idx: A*路径索引列表 [(i,j), ...]
        grid_lon, grid_lat: 网格经纬度数组
        smoothness: 样条平滑度参数 s (0=通过所有点，越大越平滑)
        points_multiplier: 插值点数倍率（相对于原始点数）
    
    返回:
        smooth_lon, smooth_lat: 平滑后的经纬度坐标数组
    """
    if not path_idx or len(path_idx) < 2:
        lons = [grid_lon[i, j] for i, j in path_idx]
        lats = [grid_lat[i, j] for i, j in path_idx]
        return lons, lats
    
    # 提取原始航线点
    lon_original = np.array([grid_lon[i, j] for i, j in path_idx])
    lat_original = np.array([grid_lat[i, j] for i, j in path_idx])
    
    # 点数太少，直接返回
    if len(lon_original) < 4:
        return lon_original.tolist(), lat_original.tolist()
    
    try:
        # 样条插值（参考用户示例代码）
        # s 控制平滑度：s=0 通过所有点，s>0 允许平滑偏离
        tck, u = splprep([lon_original, lat_original], s=smoothness, k=3)
        
        # 生成更密集的参数点
        num_points = max(len(path_idx) * points_multiplier, 100)
        unew = np.linspace(0, 1, num_points)
        
        # 样条插值计算平滑坐标
        lon_smooth, lat_smooth = splev(unew, tck)
        
        return lon_smooth.tolist(), lat_smooth.tolist()
        
    except Exception as e:
        print(f"⚠️ 样条插值失败: {e}，使用原始路径")
        return lon_original.tolist(), lat_original.tolist()

def smooth_path_with_turning_points(path_idx, grid_lon, grid_lat, turning_indices, 
                                    smoothness=0, points_multiplier=10):
    """
    改进的样条插值 - 在转向点附近增加约束以减小回旋半径
    
    参数:
        path_idx: A*路径索引列表 [(i,j), ...]
        grid_lon, grid_lat: 网格经纬度数组
        turning_indices: 转向点索引列表
        smoothness: 样条平滑度参数
        points_multiplier: 插值点数倍率
    
    返回:
        smooth_lon, smooth_lat: 平滑后的经纬度坐标数组
    """
    if not path_idx or len(path_idx) < 2:
        lons = [grid_lon[i, j] for i, j in path_idx]
        lats = [grid_lat[i, j] for i, j in path_idx]
        return lons, lats
    
    # 提取原始航线点
    lon_original = np.array([grid_lon[i, j] for i, j in path_idx])
    lat_original = np.array([grid_lat[i, j] for i, j in path_idx])
    
    if len(lon_original) < 4:
        return lon_original.tolist(), lat_original.tolist()
    
    try:
        # 在转向点附近增加采样点（在原始路径中插入中间点）
        # 这样可以让样条曲线更紧密地贴合转向点
        enhanced_lon = []
        enhanced_lat = []
        
        for i in range(len(lon_original)):
            enhanced_lon.append(lon_original[i])
            enhanced_lat.append(lat_original[i])
            
            # 如果当前点是转向点或转向点附近的点，在它和下一个点之间插入额外点
            if i in turning_indices or (i > 0 and i-1 in turning_indices) or (i < len(lon_original)-1 and i+1 in turning_indices):
                if i < len(lon_original) - 1:
                    # 在当前点和下一个点之间插入2个中间点
                    for t in [0.33, 0.67]:
                        interp_lon = lon_original[i] * (1-t) + lon_original[i+1] * t
                        interp_lat = lat_original[i] * (1-t) + lat_original[i+1] * t
                        enhanced_lon.append(interp_lon)
                        enhanced_lat.append(interp_lat)
        
        enhanced_lon = np.array(enhanced_lon)
        enhanced_lat = np.array(enhanced_lat)
        
        print(f"    转向点约束: 原始{len(lon_original)}个点 → 增强{len(enhanced_lon)}个点")
        
        # 使用增强后的点进行样条插值，smoothness稍微增大以避免过拟合
        tck, u = splprep([enhanced_lon, enhanced_lat], s=smoothness * 2, k=3)
        
        # 生成平滑点
        num_points = max(len(path_idx) * points_multiplier, 100)
        unew = np.linspace(0, 1, num_points)
        lon_smooth, lat_smooth = splev(unew, tck)
        
        return lon_smooth.tolist(), lat_smooth.tolist()
        
    except Exception as e:
        print(f"⚠️ 增强样条插值失败: {e}，回退到标准方法")
        return smooth_path_spline(path_idx, grid_lon, grid_lat, smoothness, points_multiplier)

# -------------------- A*（多角度 + 连通检查） --------------------
def astar_pathfinding(grid_lon, grid_lat, is_land, depth_grid, min_safe_depth,
                      start_idx, goal_idx, neighbors, max_expand=20000, mode='normal',
                      distance_to_shore=None, min_shore_distance_m=0, 
                      port_approach_distance_m=0):
    """
    在栅格上运行 A*，返回路径
    备注：
    - neighbors 可以包含长步 (di,dj)，此函数会对每个候选移动做采样连通检测
    - mode: 'normal' 普通寻路，'line' 沿线航行
    - 支持水深安全检查和岸线距离检查（两种模式都启用）
    """
    n_rows, n_cols = grid_lon.shape
    open_heap = []
    counter = 0
    start = start_idx
    heapq.heappush(open_heap, (0.0, counter, start))
    came_from = {}
    g_score = {start: 0.0}
    closed_set = set()
    pop_count = 0

    while open_heap:
        f, _, current = heapq.heappop(open_heap)
        pop_count += 1
        
        # 每1000个节点显示一次进度
        if pop_count % 1000 == 0:
            print(f"  搜索进度: 已扩展 {pop_count} 个节点...")
        
        closed_set.add(current)

        if current == goal_idx:
            # 回溯路径
            path = [current]
            while current in came_from:
                current = came_from[current]
                path.append(current)
            path.reverse()
            print(f"  ✓ 找到路径！共扩展 {pop_count} 个节点")
            return path

        ci, cj = current
        for di, dj in neighbors:
            ni, nj = ci + di, cj + dj
            if not (0 <= ni < n_rows and 0 <= nj < n_cols):
                continue
            if is_land[ni, nj]:
                continue
            # 连通性 + 水深安全检查（整段满足最小水深）
            if not segment_depth_safety_check(ci, cj, ni, nj, is_land, depth_grid, min_safe_depth):
                continue
            
            # 岸线距离安全检查（除起点终点附近的靠港区域外）
            if distance_to_shore is not None and min_shore_distance_m > 0:
                if not segment_shore_distance_check(ci, cj, ni, nj, grid_lon, grid_lat, 
                                                   distance_to_shore, min_shore_distance_m,
                                                   start_idx, goal_idx, port_approach_distance_m):
                    continue

            # 代价为两格点间的球面距离
            lon1, lat1 = grid_lon[ci, cj], grid_lat[ci, cj]
            lon2, lat2 = grid_lon[ni, nj], grid_lat[ni, nj]
            base_dist = geod_distance(lon1, lat1, lon2, lat2)
            
            # 根据模式计算最终代价
            if mode == 'coastal':
                # 沿岸模式：鼓励靠近海岸
                if distance_to_shore is not None:
                    neighbor_shore_dist = distance_to_shore[ni, nj]
                    dist = calculate_coastal_cost(neighbor_shore_dist, base_dist)
                    
                    if dist == float('inf'):
                        continue  # 太靠近海岸，跳过
                else:
                    # 如果没有岸线距离数据，使用基础距离
                    dist = base_dist
            
            elif mode == 'line':
                # 沿线模式：优先保持在目标线上
                dist = base_dist
                # 计算偏离目标线的距离作为惩罚
                if DIRECTION in ['north', 'south']:
                    # 沿经线，惩罚经度偏离
                    deviation = abs(grid_lon[ni, nj] - START[0]) * 111000  # 转换为米
                else:
                    # 沿纬线，惩罚纬度偏离
                    deviation = abs(grid_lat[ni, nj] - START[1]) * 111000
                dist += deviation * 2  # 偏离惩罚权重
            
            else:
                # 普通模式：使用基础距离
                dist = base_dist
            
            tentative_g = g_score[current] + dist
            neighbor = (ni, nj)
            if tentative_g < g_score.get(neighbor, 1e50):
                came_from[neighbor] = current
                g_score[neighbor] = tentative_g
                counter += 1
                
                if mode == 'normal':
                    # 普通模式：使用启发式函数
                    f_score = tentative_g + heuristic_grid(ni, nj, goal_idx, grid_lon, grid_lat)
                else:
                    # 沿线模式：简化启发式（主要看是否接近目标）
                    f_score = tentative_g + heuristic_grid(ni, nj, goal_idx, grid_lon, grid_lat) * 0.5
                
                heapq.heappush(open_heap, (f_score, counter, neighbor))

        if pop_count >= max_expand:
            print(f"  ⚠️ 达到最大扩展节点数 {max_expand}，提前停止")
            break

    print("  ✗ 未找到路径")
    return None

# -------------------- 绘图函数 --------------------

def plot_depth_contours(ax, depcnt_gdf):
    """
    绘制等深线GeoJSON到墨卡托/PlateCarree地图上
    按深度值分类显示，采用更清晰的配色方案
    """
    if depcnt_gdf is None or len(depcnt_gdf) == 0:
        return
    from matplotlib.collections import LineCollection
    
    # 按深度分类的配色方案（只显示10m、20m、30m、50m）
    # 使用对比度更高的配色，便于区分
    depth_configs = {
        10: {'color': '#00CED1', 'linewidth': 0.4},  # 深青色 DarkTurquoise - 10m
        20: {'color': '#1E90FF', 'linewidth': 0.6},  # 道奇蓝 DodgerBlue - 20m
        30: {'color': '#0047AB', 'linewidth': 0.8},  # 钴蓝 Cobalt Blue - 30m
        50: {'color': '#00008B', 'linewidth': 0.8},  # 深蓝 DarkBlue - 50m
    }
    
    # 按深度分组
    depth_groups = {depth: [] for depth in depth_configs.keys()}
    
    for _, row in depcnt_gdf.iterrows():
        depth = row.get('VALDCO', None)
        try:
            depth = abs(float(depth)) if depth is not None else None
        except Exception:
            depth = None
        
        # 只处理指定深度的等深线（10m, 20m, 30m, 50m）
        if depth not in depth_configs:
            continue
            
        geom = row.geometry
        if geom is None:
            continue
        
        segs = []
        if geom.geom_type == 'LineString':
            segs.append(list(geom.coords))
        elif geom.geom_type == 'MultiLineString':
            for line in geom.geoms:
                segs.append(list(line.coords))
        
        # 存储到对应深度组
        depth_groups[depth].extend(segs)
    
    # 按深度绘制（从深到浅）
    for depth in sorted(depth_configs.keys(), reverse=True):
        lines = depth_groups[depth]
        if lines:
            config = depth_configs[depth]
            lc = LineCollection(lines, colors=config['color'], 
                              linewidths=config['linewidth'], 
                              alpha=0.8,
                              transform=ccrs.PlateCarree(), zorder=7,
                              label=f'{depth}m等深线')
            ax.add_collection(lc)

def plot_land_areas(ax, lndare_gdf):
    """绘制陆地区域（使用LNDARE多边形）"""
    if lndare_gdf is None or len(lndare_gdf) == 0:
        return
    from matplotlib.patches import Polygon as MplPolygon
    from matplotlib.collections import PatchCollection
    
    patches = []
    for _, row in lndare_gdf.iterrows():
        geom = row.geometry
        if geom is None:
            continue
        
        if geom.geom_type == 'Polygon':
            coords = list(geom.exterior.coords)
            if len(coords) > 2:
                patches.append(MplPolygon(coords, closed=True))
        elif geom.geom_type == 'MultiPolygon':
            for poly in geom.geoms:
                coords = list(poly.exterior.coords)
                if len(coords) > 2:
                    patches.append(MplPolygon(coords, closed=True))
    
    if patches:
        # 使用土黄色/棕褐色系，更像真实地图的陆地颜色
        pc = PatchCollection(patches, facecolor='#D2B48C',  # 棕褐色 (Tan)
                           edgecolor='#A0826D', linewidths=0.3,  # 深一点的边框
                           alpha=0.9,
                           transform=ccrs.PlateCarree(), zorder=4)
        ax.add_collection(pc)
        print(f"  ✓ 绘制了 {len(patches)} 个陆地区域")

def plot_sea_areas(ax, seaare_gdf):
    """绘制海域区域作为背景"""
    if seaare_gdf is None or len(seaare_gdf) == 0:
        return
    from matplotlib.patches import Polygon as MplPolygon
    from matplotlib.collections import PatchCollection
    
    patches = []
    for _, row in seaare_gdf.iterrows():
        geom = row.geometry
        if geom is None:
            continue
        
        if geom.geom_type == 'Polygon':
            coords = list(geom.exterior.coords)
            if len(coords) > 2:
                patches.append(MplPolygon(coords, closed=True))
        elif geom.geom_type == 'MultiPolygon':
            for poly in geom.geoms:
                coords = list(poly.exterior.coords)
                if len(coords) > 2:
                    patches.append(MplPolygon(coords, closed=True))
    
    if patches:
        pc = PatchCollection(patches, facecolor='#D6EBFF', 
                           edgecolor='none', alpha=0.5,
                           transform=ccrs.PlateCarree(), zorder=3)
        ax.add_collection(pc)
        print(f"  ✓ 绘制了 {len(patches)} 个海域区域")

def plot_coastlines(ax, coalne_gdf):
    """根据COALNE GeoJSON绘制海岸线"""
    if coalne_gdf is None or len(coalne_gdf) == 0:
        return
    from matplotlib.collections import LineCollection
    lines = []
    for _, row in coalne_gdf.iterrows():
        geom = row.geometry
        if geom is None:
            continue
        if geom.geom_type == 'LineString':
            lines.append(list(geom.coords))
        elif geom.geom_type == 'MultiLineString':
            for line in geom.geoms:
                lines.append(list(line.coords))
    if lines:
        lc = LineCollection(lines,
                           colors='#2F4F4F',
                           linewidths=1.0,
                           alpha=0.9,
                           transform=ccrs.PlateCarree(),
                           zorder=8)
        ax.add_collection(lc)
        print(f"  ✓ 绘制了 {len(lines)} 条海岸线")

# -------------------- 主流程 --------------------
def main():
    # grid
    print("\n正在创建网格...")
    grid_lon, grid_lat = create_grid(EXTENT, LON_STEP, LAT_STEP)
    print(f"  网格大小: {grid_lon.shape[0]} x {grid_lon.shape[1]} = {grid_lon.size} 个点")
    
    print("\n正在构建陆地掩膜...")
    is_land = build_land_mask(grid_lon, grid_lat)
    print(f"  陆地格点: {np.sum(is_land)} ({np.sum(is_land)/is_land.size*100:.1f}%)")
    print(f"  海洋格点: {np.sum(~is_land)} ({np.sum(~is_land)/is_land.size*100:.1f}%)")

    # 加载海图数据
    print("\n正在加载海图数据...")
    depcnt_gdf = load_geojson_efficiently(DEPCNT_FILE, EXTENT)
    print(f"  等深线(DEPCNT): {'✓ 已加载' if depcnt_gdf is not None and len(depcnt_gdf) > 0 else '✗ 未找到'}")
    
    soundg_gdf = load_geojson_efficiently(SOUNDG_FILE, EXTENT)
    print(f"  水深点(SOUNDG): {'✓ 已加载' if soundg_gdf is not None and len(soundg_gdf) > 0 else '✗ 未找到'}")
    
    # 构建水深栅格（使用改进的插值方法）
    print("\n正在构建水深栅格...")
    depth_grid = build_depth_grid(grid_lon, grid_lat, is_land, depcnt_gdf, soundg_gdf)

    # 计算岸线距离
    print("\n正在计算岸线距离...")
    distance_to_shore = calculate_shore_distances(grid_lon, grid_lat, is_land)
    min_shore_distance_m = nautical_miles_to_meters(MIN_SHORE_DISTANCE)
    port_approach_distance_m = nautical_miles_to_meters(PORT_APPROACH_DISTANCE)
    
    print(f"\n安全参数设置:")
    print(f"  最小安全水深: {MIN_SAFE_DEPTH} 米")
    print(f"  岸岛最小距离: {MIN_SHORE_DISTANCE} 海里 ({min_shore_distance_m/1000:.1f} 公里)")
    print(f"  靠港宽裕距离: {PORT_APPROACH_DISTANCE} 海里 ({port_approach_distance_m/1000:.1f} 公里)")
    
    # 统计水深分布
    sea_depths = depth_grid[~is_land]
    if len(sea_depths) > 0:
        print(f"海域水深统计:")
        print(f"  平均水深: {np.mean(sea_depths):.1f} 米")
        print(f"  最小水深: {np.min(sea_depths):.1f} 米")
        print(f"  最大水深: {np.max(sea_depths):.1f} 米")
        safe_ratio = np.sum(sea_depths >= MIN_SAFE_DEPTH) / len(sea_depths) * 100
        print(f"  安全水深区域: {safe_ratio:.1f}%")

    # prepare figure - 增加宽度以容纳外部图例
    print("\n正在准备海图显示...")
    fig = plt.figure(figsize=(20, 12), dpi=100)
    ax = plt.axes(projection=ccrs.Mercator(central_longitude=180))
    ax.set_extent(EXTENT, crs=ccrs.PlateCarree())
    
    # 设置背景色为浅蓝（海洋）
    ax.set_facecolor('#E6F3FF')
    
    gl = ax.gridlines(draw_labels=True, linestyle='--', color='gray', alpha=0.5)
    gl.xlocator = MultipleLocator(1 if (EXTENT[1] - EXTENT[0]) < 10 else 5)
    gl.ylocator = MultipleLocator(1 if (EXTENT[3] - EXTENT[2]) < 10 else 5)
    gl.top_labels = False
    gl.right_labels = False

    # 绘制海图要素（按图层顺序）
    print("\n正在绘制海图要素...")
    
    # 1. 海域区域（背景）
    seaare_file = f'{GEOJSON_DIR}/SEAARE.geojson'
    seaare_gdf = load_geojson_efficiently(seaare_file, EXTENT)
    if seaare_gdf is not None and len(seaare_gdf) > 0:
        plot_sea_areas(ax, seaare_gdf)
    
    # 2. 陆地区域（使用LNDARE多边形，颜色填充）
    lndare_gdf = load_geojson_efficiently(LNDARE_FILE, EXTENT)
    if lndare_gdf is not None and len(lndare_gdf) > 0:
        plot_land_areas(ax, lndare_gdf)
    else:
        # 如果没有LNDARE数据，使用栅格点显示陆地
        land_lon = grid_lon[is_land]
        land_lat = grid_lat[is_land]
        if len(land_lon) > 0:
            ax.scatter([lon360(v) for v in land_lon], land_lat, s=DOT_SIZE*1.5, marker='s',
                       alpha=0.8, color='#D2B48C', edgecolors='#A0826D', linewidths=0.1,
                       transform=ccrs.PlateCarree(), zorder=4)
            print(f"  ✓ 绘制了 {len(land_lon)} 个陆地格点（备用方式）")
    
    # 3. 海岸线
    coalne_gdf = load_geojson_efficiently(COALNE_FILE, EXTENT)
    plot_coastlines(ax, coalne_gdf)
    
    # 4. 等深线
    plot_depth_contours(ax, depcnt_gdf)

    # start/goal index + 终点自动纠偏到最近海面格点
    print("\n正在处理起点和终点...")
    
    # 处理起点
    start_idx_raw = nearest_index(grid_lon, grid_lat, START[0], START[1])
    start_grid_lon_raw = grid_lon[start_idx_raw]
    start_grid_lat_raw = grid_lat[start_idx_raw]
    
    start_idx = ensure_sea_and_safe(start_idx_raw, is_land, depth_grid, MIN_SAFE_DEPTH)
    if start_idx is None:
        raise RuntimeError("无法在网格中找到安全的海上起点，请检查范围或分辨率。")
    
    start_actual_lon = grid_lon[start_idx]
    start_actual_lat = grid_lat[start_idx]
    
    # 显示起点信息
    print(f"  起点输入: ({START[0]:.4f}°E, {START[1]:.4f}°N)")
    print(f"  最近网格点: ({start_grid_lon_raw:.4f}°E, {start_grid_lat_raw:.4f}°N)")
    if start_idx != start_idx_raw:
        print(f"  ⚠️ 起点已调整到安全海点: ({start_actual_lon:.4f}°E, {start_actual_lat:.4f}°N)")
        dist_km = geod_distance(START[0], START[1], start_actual_lon, start_actual_lat) / 1000
        print(f"  调整距离: {dist_km:.2f}公里")
    else:
        print(f"  ✓ 起点位于安全海域")
    
    # 处理终点
    goal_idx_raw = nearest_index(grid_lon, grid_lat, GOAL[0], GOAL[1])
    goal_grid_lon_raw = grid_lon[goal_idx_raw]
    goal_grid_lat_raw = grid_lat[goal_idx_raw]
    
    goal_idx = ensure_sea_and_safe(goal_idx_raw, is_land, depth_grid, MIN_SAFE_DEPTH)
    if goal_idx is None:
        raise RuntimeError("无法在网格中找到安全的海上终点，请检查范围或分辨率。")
    
    goal_plot_lon = grid_lon[goal_idx]
    goal_plot_lat = grid_lat[goal_idx]
    
    # 显示终点信息
    print(f"\n  终点输入: ({GOAL[0]:.4f}°E, {GOAL[1]:.4f}°N)")
    print(f"  最近网格点: ({goal_grid_lon_raw:.4f}°E, {goal_grid_lat_raw:.4f}°N)")
    if goal_idx != goal_idx_raw:
        print(f"  ⚠️ 终点已调整到安全海点: ({goal_plot_lon:.4f}°E, {goal_plot_lat:.4f}°N)")
        dist_km = geod_distance(GOAL[0], GOAL[1], goal_plot_lon, goal_plot_lat) / 1000
        print(f"  调整距离: {dist_km:.2f}公里")
        if is_land[goal_idx_raw]:
            print(f"  原因: 原网格点在陆地上")
        else:
            depth = depth_grid[goal_idx_raw]
            print(f"  原因: 原网格点水深不足 ({depth:.1f}m < {MIN_SAFE_DEPTH}m)")
    else:
        print(f"  ✓ 终点位于安全海域")

    # 根据模式选择邻居生成方式
    if MODE == 'normal':
        neighbors = make_grid_neighbors(REQUESTED_DIRECTIONS, scale=20)
        print(f"\n普通寻路模式: 生成{len(neighbors)}个搜索方向")
    elif MODE == 'line':
        neighbors = make_line_neighbors(DIRECTION)
        print(f"\n沿线航行模式: 生成{len(neighbors)}个搜索方向（优先保持航线）")
    elif MODE == 'coastal':
        neighbors = make_grid_neighbors(REQUESTED_DIRECTIONS, scale=20)
        print(f"\n沿岸航行模式: 生成{len(neighbors)}个搜索方向")
        print(f"  - 理想区域: {MIN_SHORE_DISTANCE}-{IDEAL_SHORE_DISTANCE}海里")
        print(f"  - 策略: 优先在理想区域内航行，自动调整代价")
    else:
        neighbors = make_grid_neighbors(REQUESTED_DIRECTIONS, scale=20)
        print(f"\n默认模式: 生成{len(neighbors)}个搜索方向")
    
    if len(neighbors) == 0:
        raise RuntimeError("生成邻居失败")

    # run A*
    print("\n开始路径规划...")
    t0 = time.time()
    path_idx = astar_pathfinding(grid_lon, grid_lat, is_land, depth_grid, MIN_SAFE_DEPTH,
                                  start_idx, goal_idx, neighbors, 
                                  max_expand=MAX_EXPAND, mode=MODE,
                                  distance_to_shore=distance_to_shore,
                                  min_shore_distance_m=min_shore_distance_m,
                                  port_approach_distance_m=port_approach_distance_m)
    t1 = time.time()
    print(f"路径规划用时: {t1-t0:.1f}秒")
    
    if path_idx is None:
        print("\n✗ 未找到可行航线")
        return
    
    # 绘制起点和终点
    goal_was_adjusted = (goal_idx != goal_idx_raw)
    ax.plot(lon360(grid_lon[start_idx]), grid_lat[start_idx], 'go', markersize=8, 
            transform=ccrs.PlateCarree(), label='起点', zorder=10)
    
    if goal_was_adjusted:
        # 确定调整原因
        if is_land[goal_idx_raw]:
            reason = "陆地"
        else:
            reason = "浅水"
        ax.plot(lon360(GOAL[0]), GOAL[1], 'r^', markersize=8, 
                transform=ccrs.PlateCarree(), label=f'原始终点({reason})', zorder=10)
        ax.plot(lon360(goal_plot_lon), goal_plot_lat, 'ro', markersize=8, 
                transform=ccrs.PlateCarree(), label='修正终点', zorder=10)
    else:
        ax.plot(lon360(goal_plot_lon), goal_plot_lat, 'r^', markersize=8, 
                transform=ccrs.PlateCarree(), label='终点', zorder=10)
    
    # 绘制目标航线（沿线模式）- 从海图边界到边界
    if MODE == 'line':
        if DIRECTION in ['north', 'south']:
            # 沿经线航行：固定经度，纬度从边界到边界
            line_lon = [START[0], START[0]]
            line_lat = [EXTENT[2], EXTENT[3]]  # 从南边界到北边界
            line_label = f'目标经线 {START[0]:.2f}°E'
        else:
            # 沿纬线航行：固定纬度，经度从边界到边界
            line_lon = [EXTENT[0], EXTENT[1]]  # 从西边界到东边界
            line_lat = [START[1], START[1]]
            line_label = f'目标纬线 {START[1]:.2f}°N'
        
        ax.plot([lon360(l) for l in line_lon], line_lat, 'r--', alpha=0.7, linewidth=2.5,
                transform=ccrs.PlateCarree(), label=line_label, zorder=8)
    
    # 检测转向点
    turning_indices = []
    turning_angles = []
    if SHOW_TURNING_POINTS:
        turning_indices, turning_angles = detect_turning_points(
            path_idx, grid_lon, grid_lat, 
            angle_threshold=TURNING_ANGLE_THRESHOLD
        )
        if turning_indices:
            print(f"\n🔄 检测到 {len(turning_indices)} 个转向点:")
            for idx, (turn_idx, angle) in enumerate(zip(turning_indices, turning_angles), 1):
                i, j = path_idx[turn_idx]
                turn_lon, turn_lat = grid_lon[i, j], grid_lat[i, j]
                print(f"   转向点 {idx}: 位置({turn_lon:.3f}°E, {turn_lat:.3f}°N), 转角={angle:.1f}°")
            
            # 在地图上标注转向点
            turn_lons = [lon360(grid_lon[path_idx[idx][0], path_idx[idx][1]]) for idx in turning_indices]
            turn_lats = [grid_lat[path_idx[idx][0], path_idx[idx][1]] for idx in turning_indices]
            ax.scatter(turn_lons, turn_lats, s=25, c='red', marker='o', 
                      edgecolors='darkred', linewidths=1.0,
                      transform=ccrs.PlateCarree(), label=f'转向点 ({len(turning_indices)}个)', zorder=11)
        else:
            print(f"\n✓ 未检测到明显转向点（阈值>{TURNING_ANGLE_THRESHOLD}°）")
    
    # 生成航路点信息
    waypoints = []
    if SHOW_WAYPOINTS:
        waypoints = generate_waypoints(
            path_idx, grid_lon, grid_lat, 
            turning_indices=turning_indices
        )
    
    # 样条插值平滑
    smooth_path = None  # 初始化
    if SMOOTHING_ENABLED:
        print(f"\n正在进行样条平滑 (s={SPLINE_SMOOTHNESS}, 倍率={SPLINE_POINTS_MULTIPLIER})...")
        smooth_lon, smooth_lat = smooth_path_spline(
            path_idx, grid_lon, grid_lat,
            smoothness=SPLINE_SMOOTHNESS,
            points_multiplier=SPLINE_POINTS_MULTIPLIER
        )
        # 创建平滑路径列表（经纬度对）
        smooth_path = list(zip(smooth_lon, smooth_lat))
        smooth_lon_plot = [lon360(lon) for lon in smooth_lon]
        # 绘制平滑航线
        ax.plot(smooth_lon_plot, smooth_lat, color='limegreen', linewidth=3,
                transform=ccrs.PlateCarree(), label='计划航线', zorder=10)
    else:
        # 绘制原始路径
        raw_lon = [lon360(grid_lon[i, j]) for i, j in path_idx]
        raw_lat = [grid_lat[i, j] for i, j in path_idx]
        # 使用原始路径作为smooth_path
        smooth_path = [(grid_lon[i, j], grid_lat[i, j]) for i, j in path_idx]
        ax.plot(raw_lon, raw_lat, color='green', linewidth=2, 
                transform=ccrs.PlateCarree(), label='计划航线', zorder=9)
    
    # 航路点已在转向点中标注，不需要额外绘制
    
    # 计算航程
    total_dist = 0
    for k in range(len(path_idx) - 1):
        i1, j1 = path_idx[k]
        i2, j2 = path_idx[k + 1]
        dist = geod_distance(grid_lon[i1, j1], grid_lat[i1, j1],
                           grid_lon[i2, j2], grid_lat[i2, j2])
        total_dist += dist
    
    total_nm = meters_to_nautical_miles(total_dist)
    print(f"\n航线统计：")
    print(f"  节点数: {len(path_idx)}")
    print(f"  总航程: {total_nm:.1f}海里 ({total_dist/1000:.1f}公里)")
    
    if MODE == 'line':
        deviation = abs(total_nm - DISTANCE_NM)
        print(f"  目标距离: {DISTANCE_NM:.1f}海里")
        print(f"  绕路距离: {deviation:.1f}海里 ({deviation/DISTANCE_NM*100:.1f}%)")
    
    elif MODE == 'coastal':
        # 计算沿岸航行统计
        avg_shore_dist = 0
        min_shore_dist = float('inf')
        max_shore_dist = 0
        in_ideal_zone_count = 0
        in_acceptable_zone_count = 0
        
        for k in range(len(path_idx)):
            i, j = path_idx[k]
            shore_dist = distance_to_shore[i, j]
            shore_nm = meters_to_nautical_miles(shore_dist)
            
            avg_shore_dist += shore_nm
            min_shore_dist = min(min_shore_dist, shore_nm)
            max_shore_dist = max(max_shore_dist, shore_nm)
            
            if MIN_SHORE_DISTANCE <= shore_nm <= IDEAL_SHORE_DISTANCE:
                in_ideal_zone_count += 1
            elif IDEAL_SHORE_DISTANCE < shore_nm <= MAX_SHORE_DISTANCE:
                in_acceptable_zone_count += 1
        
        avg_shore_dist /= len(path_idx)
        ideal_zone_percent = in_ideal_zone_count / len(path_idx) * 100
        acceptable_zone_percent = in_acceptable_zone_count / len(path_idx) * 100
        combined_percent = ideal_zone_percent + acceptable_zone_percent
        
        print(f"\n沿岸航行分析：")
        print(f"  平均离岸距离: {avg_shore_dist:.2f}海里")
        print(f"  最近离岸距离: {min_shore_dist:.2f}海里")
        print(f"  最远离岸距离: {max_shore_dist:.2f}海里")
        print(f"  理想区域占比: {ideal_zone_percent:.1f}% ({in_ideal_zone_count}/{len(path_idx)}个节点)")
        print(f"  可接受区域占比: {acceptable_zone_percent:.1f}% ({in_acceptable_zone_count}/{len(path_idx)}个节点)")
        print(f"  总体安全占比: {combined_percent:.1f}%")
    
    # 打印航路点表格
    if waypoints:
        print_waypoints_table(waypoints)
    
    # 设置标题
    if MODE == 'normal':
        title = f"普通寻路模式 (最小水深: {MIN_SAFE_DEPTH}m)"
    elif MODE == 'line':
        if DIRECTION in ['north', 'south']:
            direction_text = f"沿{START[0]:.2f}°E经线航行"
        else:
            direction_text = f"沿{START[1]:.2f}°N纬线航行"
        direction_cn = {'north': '北', 'south': '南', 'east': '东', 'west': '西'}
        title = f"{direction_text} - 向{direction_cn[DIRECTION]} {DISTANCE_NM:.1f}海里 (最小水深: {MIN_SAFE_DEPTH}m)"
    elif MODE == 'coastal':
        title = f"沿岸航行模式 (理想区域: {MIN_SHORE_DISTANCE}-{IDEAL_SHORE_DISTANCE}海里, 最小水深: {MIN_SAFE_DEPTH}m)"
    else:
        title = f"船舶路径规划 (最小水深: {MIN_SAFE_DEPTH}m)"
    
    plt.title(title, fontsize=14, fontweight='bold')
    
    # 将图例放在海图外侧右边
    ax.legend(loc='upper left', bbox_to_anchor=(1.01, 1.0), 
             fontsize=10, frameon=True, fancybox=True, shadow=True,
             borderaxespad=0)
    
    # 调整布局，为右侧图例留出空间
    plt.tight_layout(rect=[0, 0, 0.85, 1])
    
    # 返回数据而不是显示（用于多段航线统一显示）
    return {
        'grid_lon': grid_lon,
        'grid_lat': grid_lat,
        'is_land': is_land,
        'depth_grid': depth_grid,
        'distance_to_shore': distance_to_shore,
        'path_idx': path_idx,
        'smooth_path': smooth_path,
        'waypoints': waypoints,
        'fig': fig,
        'ax': ax,
        'total_nm': total_nm,
        'total_dist': total_dist,
    }

# ==================== 多段航线统一绘图 ====================
def plot_all_segments(segments_data):
    """
    统一绘制所有航段 - 合并路径后一次性平滑
    segments_data: 所有航段的数据列表
    """
    if not segments_data:
        print("❌ 没有航段数据可显示")
        return
    
    print("\n" + "="*60)
    print("正在绘制所有航段...")
    print("="*60)
    
    # 使用第一个航段的网格和海图数据（假设所有航段使用同一个范围）
    first_segment = segments_data[0]
    grid_lon = first_segment['grid_lon']
    grid_lat = first_segment['grid_lat']
    is_land = first_segment['is_land']
    
    # 创建新的图形
    fig = plt.figure(figsize=(20, 12), dpi=100)
    ax = plt.axes(projection=ccrs.Mercator(central_longitude=180))
    ax.set_extent(EXTENT, crs=ccrs.PlateCarree())
    ax.set_facecolor('#E6F3FF')
    
    gl = ax.gridlines(draw_labels=True, linestyle='--', color='gray', alpha=0.5)
    gl.xlocator = MultipleLocator(1 if (EXTENT[1] - EXTENT[0]) < 10 else 5)
    gl.ylocator = MultipleLocator(1 if (EXTENT[3] - EXTENT[2]) < 10 else 5)
    gl.top_labels = False
    gl.right_labels = False
    
    # 绘制基础海图要素
    print("  正在绘制海图基础要素...")
    
    # 海域
    seaare_file = f'{GEOJSON_DIR}/SEAARE.geojson'
    seaare_gdf = load_geojson_efficiently(seaare_file, EXTENT)
    if seaare_gdf is not None and len(seaare_gdf) > 0:
        plot_sea_areas(ax, seaare_gdf)
    
    # 陆地
    lndare_gdf = load_geojson_efficiently(LNDARE_FILE, EXTENT)
    if lndare_gdf is not None and len(lndare_gdf) > 0:
        plot_land_areas(ax, lndare_gdf)
    
    # 海岸线
    coalne_gdf = load_geojson_efficiently(COALNE_FILE, EXTENT)
    plot_coastlines(ax, coalne_gdf)
    
    # 等深线
    depcnt_file = f'{GEOJSON_DIR}/DEPCNT.geojson'
    depcnt_gdf = load_geojson_efficiently(depcnt_file, EXTENT)
    plot_depth_contours(ax, depcnt_gdf)
    
    # ========== 合并所有航段的路径 ==========
    print("\n  正在合并所有航段路径...")
    merged_path_idx = []
    total_distance_nm = 0
    segment_boundaries = []  # 记录每段在合并路径中的实际起始索引
    segment_start_points = []  # 记录每段的实际起点坐标（用于准确标注）
    segment_end_points = []    # 记录每段的实际终点坐标
    
    for i, segment_data in enumerate(segments_data):
        path_idx = segment_data['path_idx']
        total_nm = segment_data['total_nm']
        total_distance_nm += total_nm
        
        if len(path_idx) == 0:
            continue
        
        # 记录当前段的实际起点和终点（用于标注）
        start_i, start_j = path_idx[0]
        end_i, end_j = path_idx[-1]
        segment_start_points.append((grid_lon[start_i, start_j], grid_lat[start_i, start_j]))
        segment_end_points.append((grid_lon[end_i, end_j], grid_lat[end_i, end_j]))
        
        # 合并路径（避免重复点）
        if i == 0:
            # 第一段：记录起始位置并全部添加
            segment_boundaries.append(len(merged_path_idx))
            merged_path_idx.extend(path_idx)
        else:
            # 后续段：检查是否与上一段终点重复
            if len(merged_path_idx) > 0 and len(path_idx) > 0 and path_idx[0] == merged_path_idx[-1]:
                # 起点重复，记录当前位置（上一段终点），然后跳过第一个点
                segment_boundaries.append(len(merged_path_idx) - 1)  # 指向重复点
                merged_path_idx.extend(path_idx[1:])
                print(f"    第{i+1}段与第{i}段终点重复，已合并")
            else:
                # 起点不重复（可能有间隙），记录当前位置并全部添加
                segment_boundaries.append(len(merged_path_idx))
                merged_path_idx.extend(path_idx)
                # 计算间隙距离
                if len(merged_path_idx) > len(path_idx):
                    prev_end_i, prev_end_j = merged_path_idx[len(merged_path_idx) - len(path_idx) - 1]
                    gap_dist = geod_distance(
                        grid_lon[prev_end_i, prev_end_j], grid_lat[prev_end_i, prev_end_j],
                        grid_lon[start_i, start_j], grid_lat[start_i, start_j]
                    )
                    print(f"    ⚠️ 第{i+1}段与第{i}段存在间隙: {meters_to_nautical_miles(gap_dist):.2f}海里")
    
    print(f"  ✓ 合并完成: {len(merged_path_idx)} 个路径点，{len(segments_data)} 段")
    print(f"  ✓ 段边界索引: {segment_boundaries}")
    
    # ========== 对合并后的完整路径进行转向点检测 ==========
    print("\n  正在检测整体转向点...")
    turning_indices = []
    turning_angles = []
    
    if SHOW_TURNING_POINTS and len(merged_path_idx) >= 3:
        turning_indices, turning_angles = detect_turning_points(
            merged_path_idx, grid_lon, grid_lat,
            angle_threshold=TURNING_ANGLE_THRESHOLD
        )
        if turning_indices:
            print(f"  ✓ 检测到 {len(turning_indices)} 个转向点")
        else:
            print(f"  ✓ 未检测到明显转向点（阈值>{TURNING_ANGLE_THRESHOLD}°）")
    
    # ========== 对完整路径进行一次性样条平滑 ==========
    unified_smooth_path = None
    
    if SMOOTHING_ENABLED and len(merged_path_idx) >= 2:
        print(f"\n  正在对完整路径进行样条平滑...")
        
        # 如果有转向点，使用改进的平滑方法（减小回旋半径）
        if turning_indices and len(turning_indices) > 0:
            print(f"  使用转向点约束平滑方法（{len(turning_indices)}个转向点）")
            smooth_lon, smooth_lat = smooth_path_with_turning_points(
                merged_path_idx, grid_lon, grid_lat,
                turning_indices=turning_indices,
                smoothness=SPLINE_SMOOTHNESS,
                points_multiplier=SPLINE_POINTS_MULTIPLIER
            )
        else:
            print(f"  使用标准平滑方法 (s={SPLINE_SMOOTHNESS}, 倍率={SPLINE_POINTS_MULTIPLIER})")
            smooth_lon, smooth_lat = smooth_path_spline(
                merged_path_idx, grid_lon, grid_lat,
                smoothness=SPLINE_SMOOTHNESS,
                points_multiplier=SPLINE_POINTS_MULTIPLIER
            )
        
        unified_smooth_path = list(zip(smooth_lon, smooth_lat))
        print(f"  ✓ 平滑完成: 生成 {len(unified_smooth_path)} 个平滑点")
    
    # ========== 绘制引导线（沿线航行模式） ==========
    for i, segment_data in enumerate(segments_data):
        segment_obj = route_segments[i]
        
        if segment_obj.mode == 'line':
            start = segment_obj.start
            direction = segment_obj.params.get('direction')
            
            # 绘制目标经线/纬线（从海图边界到边界）
            if direction in ['north', 'south']:
                line_lon = [start[0], start[0]]
                line_lat = [EXTENT[2], EXTENT[3]]
                guide_label = f'目标经线 {start[0]:.2f}°E (第{i+1}段)'
            else:  # east or west
                line_lon = [EXTENT[0], EXTENT[1]]
                line_lat = [start[1], start[1]]
                guide_label = f'目标纬线 {start[1]:.2f}°N (第{i+1}段)'
            
            ax.plot([lon360(l) for l in line_lon], line_lat,
                   'r--', alpha=0.7, linewidth=2.5,
                   transform=ccrs.PlateCarree(), zorder=8,
                   label=guide_label)
    
    # ========== 绘制统一平滑后的航线 ==========
    print("\n  正在绘制统一平滑航线...")
    
    if unified_smooth_path is not None and len(unified_smooth_path) > 0:
        # 绘制平滑航线
        smooth_lon_plot = [lon360(p[0]) for p in unified_smooth_path]
        smooth_lat_plot = [p[1] for p in unified_smooth_path]
        ax.plot(smooth_lon_plot, smooth_lat_plot, '-', color='limegreen', linewidth=3.0,
               label='计划航线（统一平滑）', transform=ccrs.PlateCarree(), zorder=10, alpha=0.9)
        print(f"  ✓ 统一平滑航线已绘制")
    else:
        # 如果没有平滑，绘制原始合并路径
        if len(merged_path_idx) > 0:
            path_lon = [lon360(grid_lon[i, j]) for i, j in merged_path_idx]
            path_lat = [grid_lat[i, j] for i, j in merged_path_idx]
            ax.plot(path_lon, path_lat, '-', color='green', linewidth=2.0,
                   label='计划航线', transform=ccrs.PlateCarree(), zorder=9, alpha=0.9)
            print(f"  ✓ 原始航线已绘制")
    
    # ========== 标注起点、终点和转向点 ==========
    # 收集所有段的起点和终点（使用记录的实际坐标）
    all_start_points = []
    all_end_points = []
    
    for i in range(len(segment_start_points)):
        segment_num = i + 1
        
        # 起点（使用记录的实际起点坐标）
        start_lon, start_lat = segment_start_points[i]
        all_start_points.append((lon360(start_lon), start_lat, segment_num))
        
        # 终点（使用记录的实际终点坐标）
        end_lon, end_lat = segment_end_points[i]
        all_end_points.append((lon360(end_lon), end_lat, segment_num))
    
    # 绘制起点
    if all_start_points:
        start_lons = [p[0] for p in all_start_points]
        start_lats = [p[1] for p in all_start_points]
        ax.scatter(start_lons, start_lats, s=100, c='green', marker='o',
                  edgecolors='darkgreen', linewidths=1.5,
                  transform=ccrs.PlateCarree(), label='起点', zorder=11)
    
    # 绘制终点
    if all_end_points:
        end_lons = [p[0] for p in all_end_points]
        end_lats = [p[1] for p in all_end_points]
        ax.scatter(end_lons, end_lats, s=100, c='red', marker='^',
                  edgecolors='darkred', linewidths=1.5,
                  transform=ccrs.PlateCarree(), label='终点', zorder=11)
    
    # 绘制转向点（基于合并后路径的转向点检测）
    if turning_indices:
        turn_lons = [lon360(grid_lon[merged_path_idx[idx][0], merged_path_idx[idx][1]]) 
                    for idx in turning_indices]
        turn_lats = [grid_lat[merged_path_idx[idx][0], merged_path_idx[idx][1]] 
                    for idx in turning_indices]
        ax.scatter(turn_lons, turn_lats, s=25, c='red', marker='o',
                  edgecolors='darkred', linewidths=1.0,
                  transform=ccrs.PlateCarree(),
                  label=f'转向点 ({len(turning_indices)}个)', zorder=11)
    
    # ========== 生成航路点信息（基于合并路径） ==========
    if SHOW_WAYPOINTS:
        print("\n  正在生成航路点信息...")
        waypoints = generate_waypoints(
            merged_path_idx, grid_lon, grid_lat,
            turning_indices=turning_indices
        )
        if waypoints:
            print_waypoints_table(waypoints)
    
    # 设置标题
    title = f"多段航线规划 ({len(segments_data)}段, 总计{total_distance_nm:.1f}海里)"
    plt.title(title, fontsize=16, fontweight='bold', pad=20)
    
    # 图例（与单段显示风格一致）
    ax.legend(loc='center left', bbox_to_anchor=(1.02, 0.5),
             fontsize=10, frameon=True, fancybox=True, shadow=True,
             borderaxespad=0)
    
    # 调整布局
    plt.tight_layout(rect=[0, 0, 0.85, 1])
    
    # 保存图像
    output_filename = f'multi_segment_route_{len(segments_data)}段.png'
    plt.savefig(output_filename, dpi=300, bbox_inches='tight')
    print(f"\n✅ 海图已保存: {output_filename}")
    
    print("\n✓ 所有航段绘制完成")
    plt.show()

# ==================== 多段路径管理 ====================
class RouteSegment:
    """航段信息类"""
    def __init__(self, segment_id, mode, start, goal, params):
        self.id = segment_id
        self.mode = mode
        self.start = start
        self.goal = goal
        self.params = params  # 存储各种参数
        self.path = None
        self.smooth_path = None
        self.waypoints = None
        self.stats = {}

def add_route_segment(mode):
    """添加一个航段"""
    global START, GOAL, DIRECTION, DISTANCE_NM, MODE
    
    segment_id = len(route_segments) + 1
    
    # 保存当前参数
    params = {
        'min_safe_depth': MIN_SAFE_DEPTH,
        'min_shore_distance': MIN_SHORE_DISTANCE,
        'direction': DIRECTION if mode == 'line' else None,
        'distance_nm': DISTANCE_NM if mode == 'line' else None,
    }
    
    if mode == 'coastal':
        params['ideal_shore_distance'] = IDEAL_SHORE_DISTANCE
        params['max_shore_distance'] = MAX_SHORE_DISTANCE
    
    segment = RouteSegment(segment_id, mode, START, GOAL, params)
    route_segments.append(segment)
    
    mode_names = {'normal': '普通寻路', 'line': '沿线航行', 'coastal': '沿岸航行'}
    print(f"\n✅ 已添加第 {segment_id} 段航线")
    print(f"   起点: ({START[0]:.4f}°E, {START[1]:.4f}°N)")
    print(f"   终点: ({GOAL[0]:.4f}°E, {GOAL[1]:.4f}°N)")
    print(f"   模式: {mode_names[mode]}")
    
    return segment

# 运行
if __name__ == "__main__":
    print("="*60)
    print("船舶路径规划系统 - 多段航线版本")
    print("="*60)
    print("💡 支持规划多段连续航线，最后统一显示")
    
    try:
        # 循环添加航段
        while True:
            print("\n" + "="*60)
            print(f"当前已规划 {len(route_segments)} 段航线")
            print("="*60)
            
            # 选择模式
            MODE = get_user_mode()
            
            # 根据模式获取参数
            if MODE == 'normal':
                get_normal_mode_params()
            elif MODE == 'line':
                get_line_mode_params()
            elif MODE == 'coastal':
                get_coastal_mode_params()
            else:
                get_normal_mode_params()
            
            # 添加航段
            add_route_segment(MODE)
            
            # 询问是否继续添加
            print("\n" + "-"*60)
            continue_choice = input("是否继续添加航段？(y/n，回车默认n): ").strip().lower()
            if continue_choice not in ['y', 'yes', '是']:
                break
            
            # 建议使用上一段的终点作为下一段的起点
            suggested_start = get_next_segment_start()
            if suggested_start:
                print(f"\n💡 提示：上一段终点为 ({suggested_start[0]:.4f}°E, {suggested_start[1]:.4f}°N)")
                print(f"   建议将其作为下一段的起点以保证航线连续")
        
        # 规划所有航段
        print("\n" + "="*60)
        print(f"开始规划 {len(route_segments)} 段航线")
        print("="*60)
        
        segments_data = []  # 存储所有航段的规划结果
        mode_names = {'normal': '普通寻路', 'line': '沿线航行', 'coastal': '沿岸航行'}
        
        for i, segment in enumerate(route_segments, 1):
            print(f"\n正在规划第 {i}/{len(route_segments)} 段...")
            print(f"  模式: {mode_names[segment.mode]}")
            print(f"  起点: ({segment.start[0]:.4f}°E, {segment.start[1]:.4f}°N)")
            print(f"  终点: ({segment.goal[0]:.4f}°E, {segment.goal[1]:.4f}°N)")
            
            # 恢复参数
            START = segment.start
            GOAL = segment.goal
            MODE = segment.mode
            MIN_SAFE_DEPTH = segment.params['min_safe_depth']
            MIN_SHORE_DISTANCE = segment.params['min_shore_distance']
            
            if MODE == 'line':
                DIRECTION = segment.params['direction']
                DISTANCE_NM = segment.params['distance_nm']
            elif MODE == 'coastal':
                IDEAL_SHORE_DISTANCE = segment.params['ideal_shore_distance']
                MAX_SHORE_DISTANCE = segment.params['max_shore_distance']
            
            # 运行寻路并获取结果
            print("  开始构建网格和寻路...")
            result = main()
            
            # 保存结果
            segment.path = result['path_idx']
            segment.smooth_path = result['smooth_path']
            segment.waypoints = result['waypoints']
            segment.stats = {
                'total_nm': result['total_nm'],
                'total_dist': result['total_dist'],
            }
            segments_data.append(result)
            
            print(f"  ✓ 第 {i} 段规划完成: {result['total_nm']:.1f}海里")
        
        print("\n✅ 所有航段规划完成")
        
        # 统一绘制所有航段
        print("\n" + "="*60)
        print("开始绘制完整航线...")
        print("="*60)
        plot_all_segments(segments_data)
        
        print("\n程序执行完成")
        
    except KeyboardInterrupt:
        print("\n\n用户中断程序")
    except Exception as e:
        print(f"\n程序执行出错: {e}")
        import traceback
        traceback.print_exc()
