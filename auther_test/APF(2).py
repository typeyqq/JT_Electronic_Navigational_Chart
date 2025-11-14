import numpy as np
import matplotlib
import matplotlib.pyplot as plt
import matplotlib.animation as animation
from matplotlib.patches import Circle, Rectangle
import math
import geopandas as gpd
import os
import json
from datetime import datetime
from shapely.geometry import box
from flask import Flask, jsonify, request
from flask_cors import CORS
import threading
import requests

try:
    matplotlib.use('TkAgg')
except ImportError:
    try:
        matplotlib.use('Qt5Agg')
    except ImportError:
        matplotlib.use('Agg')  # Fallback backend

GEOJSON_DIR = r'D:\python projects\python pr\demo\geojson_ok'
LNDARE_FILE = os.path.join(GEOJSON_DIR, 'LNDARE.geojson')  # 陆地区域
COALNE_FILE = os.path.join(GEOJSON_DIR, 'COALNE.geojson')  # 海岸线
DEPCNT_FILE = os.path.join(GEOJSON_DIR, 'DEPCNT.geojson')  # 等深线
SOUNDG_FILE = os.path.join(GEOJSON_DIR, 'SOUNDG.geojson')  # 水深点数据
SEAARE_FILE = os.path.join(GEOJSON_DIR, 'SEAARE.geojson')  # 海域区域
DEPARE_FILE = os.path.join(GEOJSON_DIR, 'DEPARE.geojson')  # 深度区域数据

METERS_PER_DEGREE = 111120.0  # 米/度


# ==================== 路径文件接口 ====================

class PathFileInterface:
    """路径文件接口类 - JSON格式路径文件读写"""

    @staticmethod
    def load_path_from_json(file_path):
        """从JSON文件加载A*路径"""
        try:
            with open(file_path, 'r', encoding='utf-8') as f:
                data = json.load(f)

            # 支持多种JSON格式
            if 'path_points' in data:
                path_points = data['path_points']
            elif 'route' in data and 'path' in data['route']:
                # 支持嵌套的 route.path 格式
                path_points = data['route']['path']
            elif 'path' in data:
                path_points = data['path']
            elif 'points' in data:
                path_points = data['points']
            else:
                path_points = data

            path = [(float(point[0]), float(point[1])) for point in path_points]
            print(
                f"✓ 加载路径: {len(path)}个点 - 起点({path[0][0]:.2f},{path[0][1]:.2f}) 终点({path[-1][0]:.2f},{path[-1][1]:.2f})")
            return path

        except FileNotFoundError:
            print(f"✗ 错误: 文件不存在 - {file_path}")
            return None
        except json.JSONDecodeError as e:
            print(f"✗ 错误: JSON格式错误 - {e}")
            return None
        except Exception as e:
            print(f"✗ 错误: 加载路径失败 - {e}")
            return None

    @staticmethod
    def save_path_to_json(path_points, file_path, metadata=None):
        """保存路径到JSON文件"""
        try:
            data = {
                "version": "1.0",
                "path_info": {
                    "total_points": len(path_points),
                    "start_point": list(path_points[0]) if len(path_points) > 0 else None,
                    "end_point": list(path_points[-1]) if len(path_points) > 0 else None,
                },
                "path_points": [list(point) for point in path_points]
            }

            # 添加额外的元数据
            if metadata:
                data["path_info"].update(metadata)

            with open(file_path, 'w', encoding='utf-8') as f:
                json.dump(data, f, indent=2, ensure_ascii=False)

            print(f"✓ 路径已保存到JSON文件: {file_path}")
            return True

        except Exception as e:
            print(f"✗ 错误: 保存路径失败 - {e}")
            return False


class StaticObstacleShip:
    """静态障碍船舶类"""

    def __init__(self, x, y, ship_id, size=1.0):
        self.x = x
        self.y = y
        self.ship_id = ship_id
        self.size = size  # 船舶尺寸
        # 静态障碍物半径：25米（转换为度）
        self.radius_meters = 25.0  # 半径（米）
        self.radius = 25.0 / METERS_PER_DEGREE  # 半径（度）≈ 0.000225度


class DynamicObstacleShip:
    """动态障碍船舶类 - 支持人工输入船舶信息"""

    def __init__(self, x, y, ship_id, size=1.0, speed=45.0, heading=0.0):
        self.x = x
        self.y = y
        self.ship_id = ship_id
        self.size = size  # 船舶尺寸
        # 动态船半径：100米（转换为度）
        self.radius_meters = 100.0  # 半径（米）
        self.radius = 100.0 / METERS_PER_DEGREE  # 半径（度）≈ 0.0009度
        # 最小安全距离圈（本船不能进入的区域）：使用米制，3000米
        self.min_safe_distance_meters = 2000.0  # 最小安全距离（米）
        self.min_safe_distance = 2000.0 / METERS_PER_DEGREE

        # 运动参数
        self.speed = speed  # 船舶速度（海里/小时）
        self.heading = heading  # 船舶航向（弧度）

        # 将海里/小时转换为度/分钟
        # 1海里 ≈ 1/60度，1小时 = 60分钟
        # 所以海里/小时 = (海里/小时) * (1/60度/海里) / (60分钟/小时) = 速度/3600 度/分钟
        speed_deg_per_min = speed / 3600.0
        # 航海坐标系：0°=正北，90°=正东，180°=正南，270°=正西（顺时针）
        self.vx = speed_deg_per_min * math.sin(heading)  # x方向速度分量（东）
        self.vy = speed_deg_per_min * math.cos(heading)  # y方向速度分量（北）

        # 路径记录（用于可视化）
        self.path_x = [x]
        self.path_y = [y]

        # 运动状态
        self.is_moving = True  # 是否正在运动

    def update_position(self, dt):
        """更新动态障碍船位置"""
        if self.is_moving:
            # 更新位置
            self.x += self.vx * dt
            self.y += self.vy * dt

            # 记录路径
            self.path_x.append(self.x)
            self.path_y.append(self.y)

    def set_speed(self, new_speed):
        """设置船舶速度（海里/小时）"""
        self.speed = new_speed
        # 将海里/小时转换为度/分钟
        speed_deg_per_min = new_speed / 3600.0
        # 航海坐标系：0°=正北，90°=正东，180°=正南，270°=正西（顺时针）
        self.vx = speed_deg_per_min * math.sin(self.heading)
        self.vy = speed_deg_per_min * math.cos(self.heading)

    def set_heading(self, new_heading):
        """设置船舶航向（航海坐标系：0°=正北，顺时针）"""
        self.heading = new_heading
        # 将海里/小时转换为度/分钟
        speed_deg_per_min = self.speed / 3600.0
        # 航海坐标系：0°=正北，90°=正东，180°=正南，270°=正西（顺时针）
        self.vx = speed_deg_per_min * math.sin(new_heading)
        self.vy = speed_deg_per_min * math.cos(new_heading)

    def set_velocity(self, vx, vy):
        """直接设置速度分量（度/分钟）"""
        self.vx = vx
        self.vy = vy
        # 将度/分钟转换为海里/小时
        speed_deg_per_min = math.sqrt(vx ** 2 + vy ** 2)
        self.speed = speed_deg_per_min * 3600.0  # 转换为海里/小时
        if speed_deg_per_min > 0:
            # 从速度分量反推航海航向（0°=正北，顺时针）
            # vx = speed * sin(heading), vy = speed * cos(heading)
            # 所以 heading = atan2(vx, vy)
            self.heading = math.atan2(vx, vy)

    def stop(self):
        """停止船舶运动"""
        self.is_moving = False
        self.vx = 0.0
        self.vy = 0.0
        self.speed = 0.0

    def start(self):
        """开始船舶运动"""
        self.is_moving = True


class RestrictedArea:
    """禁航区类 - 矩形禁航区"""

    def __init__(self, center_x, center_y, width, height, area_id, repulsion_strength=1.0):
        self.center_x = center_x
        self.center_y = center_y
        self.width = width
        self.height = height
        self.area_id = area_id
        self.repulsion_strength = repulsion_strength  # 斥力强度系数

        # 计算禁航区边界
        self.x_min = center_x - width / 2
        self.x_max = center_x + width / 2
        self.y_min = center_y - height / 2
        self.y_max = center_y + height / 2

        # 计算禁航区对角线长度作为影响半径
        self.radius = math.sqrt(width ** 2 + height ** 2) / 2
        # 安全距离（禁航区边界外的最小安全距离）
        self.safe_distance = max(width, height) * 0.15


class PolygonRestrictedArea:
    """多边形禁航区类 - 用户输入顶点，按顺序连接"""

    def __init__(self, vertices, area_id, repulsion_strength=1.0):
        """
        初始化多边形禁航区

        参数:
            vertices: 顶点列表 [(x1,y1), (x2,y2), (x3,y3), ...]
            area_id: 禁航区ID
            repulsion_strength: 斥力强度系数
        """
        self.vertices = vertices  # 顶点列表
        self.area_id = area_id
        self.repulsion_strength = repulsion_strength

        # 计算中心点（所有顶点的平均值）
        self.center_x = sum(v[0] for v in vertices) / len(vertices)
        self.center_y = sum(v[1] for v in vertices) / len(vertices)

        # 计算边界框（用于快速判断）
        x_coords = [v[0] for v in vertices]
        y_coords = [v[1] for v in vertices]
        self.x_min = min(x_coords)
        self.x_max = max(x_coords)
        self.y_min = min(y_coords)
        self.y_max = max(y_coords)

        # 计算最大距离作为影响半径（从中心到最远顶点的距离）
        max_dist = 0
        for vx, vy in vertices:
            dist = math.sqrt((vx - self.center_x) ** 2 + (vy - self.center_y) ** 2)
            if dist > max_dist:
                max_dist = dist
        self.radius = max_dist

        # 安全距离（禁航区边界外的最小安全距离）
        width = self.x_max - self.x_min
        height = self.y_max - self.y_min
        self.safe_distance = max(width, height) * 0.15

    def point_in_polygon(self, x, y):
        """
        判断点(x,y)是否在多边形内（射线法）
        """
        n = len(self.vertices)
        inside = False

        p1x, p1y = self.vertices[0]
        for i in range(1, n + 1):
            p2x, p2y = self.vertices[i % n]
            if y > min(p1y, p2y):
                if y <= max(p1y, p2y):
                    if x <= max(p1x, p2x):
                        if p1y != p2y:
                            xinters = (y - p1y) * (p2x - p1x) / (p2y - p1y) + p1x
                        if p1x == p2x or x <= xinters:
                            inside = not inside
            p1x, p1y = p2x, p2y

        return inside

    def distance_to_edge(self, x, y):
        """
        计算点(x,y)到多边形边界的最短距离
        """
        min_distance = float('inf')
        n = len(self.vertices)

        for i in range(n):
            # 获取多边形的一条边
            p1 = self.vertices[i]
            p2 = self.vertices[(i + 1) % n]

            # 计算点到线段的距离
            dist = self._point_to_segment_distance(x, y, p1[0], p1[1], p2[0], p2[1])
            if dist < min_distance:
                min_distance = dist

        return min_distance

    def _point_to_segment_distance(self, px, py, x1, y1, x2, y2):
        """计算点到线段的最短距离"""
        # 向量 v = (x2-x1, y2-y1)
        # 向量 w = (px-x1, py-y1)
        dx = x2 - x1
        dy = y2 - y1

        # 线段长度的平方
        l2 = dx * dx + dy * dy

        if l2 == 0:
            # 线段退化为点
            return math.sqrt((px - x1) ** 2 + (py - y1) ** 2)

        # 计算投影参数 t
        t = max(0, min(1, ((px - x1) * dx + (py - y1) * dy) / l2))

        # 计算投影点
        proj_x = x1 + t * dx
        proj_y = y1 + t * dy

        # 返回点到投影点的距离
        return math.sqrt((px - proj_x) ** 2 + (py - proj_y) ** 2)


class OwnShip:
    """本船类"""

    def __init__(self, x, y, target_x, target_y, global_path=None):
        self.x = x
        self.y = y
        self.start_x = x
        self.start_y = y
        self.target_x = target_x
        self.target_y = target_y
        self.original_target_x = target_x
        self.original_target_y = target_y

        # 全局路径（A*路径）
        self.global_path = global_path  # 格式: [(x1,y1), (x2,y2), ...]

        # 船舶参数
        # 本船半径：100米（转换为度）
        self.radius_meters = 100.0  # 半径（米）
        self.radius = 100.0 / METERS_PER_DEGREE  # 半径（度）≈ 0.0009度
        self.max_speed = 0.08
        self.current_speed = 0.08

        # 运动状态 - 给船舶一个初始朝向目标的速度
        initial_dx = target_x - x  # 东方向（经度差）
        initial_dy = target_y - y  # 北方向（纬度差）
        initial_distance = math.sqrt(initial_dx ** 2 + initial_dy ** 2)
        if initial_distance > 0:
            # 直接计算航海航向（0°=正北，顺时针）
            # heading = atan2(dx, dy) 其中dx是东方向，dy是北方向
            self.heading = math.atan2(initial_dx, initial_dy)
            # 根据航向计算速度分量（航海坐标系）
            # vx = speed * sin(heading), vy = speed * cos(heading)
            self.vx = self.max_speed * math.sin(self.heading)
            self.vy = self.max_speed * math.cos(self.heading)
        else:
            self.vx = 0.0
            self.vy = 0.0
            self.heading = 0.0  # 如果已在目标点，航向设为0（正北）

        # 路径记录
        self.path_x = [x]
        self.path_y = [y]
        self.original_path_x = []  # 原始路径
        self.original_path_y = []

        # 路径跟踪相关
        self.current_path_index = 0
        self.path_following = True

        # 临时目标点管理
        self.temp_targets = []
        self.current_temp_target = None
        self.temp_target_index = 0
        self.target_switching_distance = 0.002

        # 状态标志
        self.avoiding = False
        self.returning_to_route = False

        # 返回原航线时间跟踪
        self.return_start_time = None
        self.return_duration = 0.0

        # 动态障碍物距离跟踪（用于判断是否在远离）
        self.prev_dynamic_obstacle_distances = {}  # 键：障碍物ID，值：上一帧的距离

        # 静态障碍物距离跟踪（用于判断是否在远离）
        self.prev_static_obstacle_distances = {}  # 键：障碍物ID，值：上一帧的距离

        # 静态障碍物位置跟踪（用于判断是否已经绕过障碍物）
        self.static_obstacle_passed = {}  # 键：障碍物ID，值：是否已经绕过

        # 计算原始路径（使用A*路径或直线路径）
        self.calculate_original_path()

    def calculate_original_path(self):
        """计算原始航路 - 使用A*全局路径或直线路径"""

        # 如果提供了全局路径（A*路径），使用它
        if self.global_path is not None and len(self.global_path) > 0:
            print(f"\n{'=' * 50}")
            print(f"使用A*全局路径作为初始路径")
            print(f"{'=' * 50}")
            print(f"路径点数量: {len(self.global_path)}")
            print(f"起点: ({self.global_path[0][0]:.6f}, {self.global_path[0][1]:.6f})")
            print(f"终点: ({self.global_path[-1][0]:.6f}, {self.global_path[-1][1]:.6f})")

            # 直接使用A*路径点
            self.original_path_x = [point[0] for point in self.global_path]
            self.original_path_y = [point[1] for point in self.global_path]

            # 对A*路径进行插值，增加路径点密度以提高跟踪精度
            self._interpolate_path()
            print(f"插值后路径点数量: {len(self.original_path_x)}")

        else:
            # 没有提供全局路径，使用原来的直线路径方法
            print(f"\n{'=' * 50}")
            print(f"使用默认直线路径")
            print(f"{'=' * 50}")

            # 大幅增加路径点数量，实现"无数个点"的效果
            steps = 5000  # 增加到5000个点，提供更精细的路径跟踪

            # 计算总距离，根据距离动态调整点密度
            total_distance = math.sqrt((self.original_target_x - self.start_x) ** 2 +
                                       (self.original_target_y - self.start_y) ** 2)

            # 根据距离调整步数，确保每0.001度至少有一个点
            min_steps = int(total_distance / 0.001)
            steps = max(steps, min_steps)

            for i in range(steps + 1):
                t = i / steps
                x = self.start_x + t * (self.original_target_x - self.start_x)
                y = self.start_y + t * (self.original_target_y - self.start_y)
                self.original_path_x.append(x)
                self.original_path_y.append(y)

        # 初始化路径跟踪参数
        self.path_points = list(zip(self.original_path_x, self.original_path_y))
        self.current_target_index = 0
        self.path_completion_threshold = 0.005  # 路径点完成阈值

        # 注意：临时目标点系统在开始时是关闭的，只在避障结束后启动

    def _interpolate_path(self):
        """对A*路径进行插值，增加路径点密度"""
        if len(self.original_path_x) < 2:
            return

        interpolated_x = []
        interpolated_y = []

        # 在每两个相邻路径点之间插值
        for i in range(len(self.original_path_x) - 1):
            x1, y1 = self.original_path_x[i], self.original_path_y[i]
            x2, y2 = self.original_path_x[i + 1], self.original_path_y[i + 1]

            # 计算两点间距离
            dist = math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2)

            # 根据距离确定插值点数量（每0.001度插一个点）
            num_points = max(2, int(dist / 0.001))

            for j in range(num_points):
                t = j / num_points
                x = x1 + t * (x2 - x1)
                y = y1 + t * (y2 - y1)
                interpolated_x.append(x)
                interpolated_y.append(y)

        # 添加最后一个点
        interpolated_x.append(self.original_path_x[-1])
        interpolated_y.append(self.original_path_y[-1])

        self.original_path_x = interpolated_x
        self.original_path_y = interpolated_y

    def set_global_path(self, path_points):
        """
        设置全局路径（A*路径）- 用于在创建船舶后动态加载路径
        """
        if path_points is None or len(path_points) == 0:
            print("警告：提供的路径为空，保持原有路径")
            return

        print(f"\n{'=' * 50}")
        print(f"动态设置A*全局路径")
        print(f"{'=' * 50}")
        print(f"路径点数量: {len(path_points)}")

        # 更新路径
        self.global_path = path_points
        self.original_path_x = [point[0] for point in path_points]
        self.original_path_y = [point[1] for point in path_points]

        # 进行插值
        self._interpolate_path()
        print(f"插值后路径点数量: {len(self.original_path_x)}")

        # 重新初始化路径跟踪
        self.path_points = list(zip(self.original_path_x, self.original_path_y))
        self.current_target_index = 0
        print(f"路径设置完成！")

    def distance_to_target(self):
        """到目标的距离"""
        return math.sqrt((self.target_x - self.x) ** 2 + (self.target_y - self.y) ** 2)

    def distance_to_obstacle(self, obstacle):
        """到障碍物的距离"""
        return math.sqrt((obstacle.x - self.x) ** 2 + (obstacle.y - self.y) ** 2)

    def initialize_temp_targets(self):
        """初始化临时目标点系统"""
        self.temp_targets = []
        self.current_temp_target = None
        self.temp_target_index = 0

    def get_next_temp_target(self):
        """获取船舶前方的临时目标点 - 优先使用A*路径上的点"""
        look_ahead_distance = 0.08

        # 如果正在避障或返回原航线，且存在路径点，优先使用路径上的点
        if (self.avoiding or self.returning_to_route) and self.path_points:
            # 找到当前位置在路径上的最近点索引
            min_distance = float('inf')
            closest_index = 0

            for i in range(len(self.path_points)):
                dx = self.path_points[i][0] - self.x
                dy = self.path_points[i][1] - self.y
                distance = math.sqrt(dx ** 2 + dy ** 2)
                if distance < min_distance:
                    min_distance = distance
                    closest_index = i

            # 从最近点开始，沿着路径向前查找，找到前瞻距离处的点
            target_index = closest_index
            for i in range(closest_index, len(self.path_points)):
                dx = self.path_points[i][0] - self.x
                dy = self.path_points[i][1] - self.y
                distance = math.sqrt(dx ** 2 + dy ** 2)
                if distance >= look_ahead_distance:
                    target_index = i
                    break

            # 确保索引不越界
            target_index = min(target_index, len(self.path_points) - 1)
            temp_target_x = self.path_points[target_index][0]
            temp_target_y = self.path_points[target_index][1]

            return temp_target_x, temp_target_y

        # 如果没有路径点或不在避障/返回原航线状态，使用基于航向的方法
        current_heading = self.heading
        current_speed = math.sqrt(self.vx ** 2 + self.vy ** 2)

        temp_target_x = self.x + look_ahead_distance * math.sin(current_heading)
        temp_target_y = self.y + look_ahead_distance * math.cos(current_heading)

        if current_speed < 0.01:
            # 如果速度很低，尝试使用路径点
            if self.path_points:
                closest_x, closest_y = self.get_closest_path_point()
                target_dx = closest_x - self.x
                target_dy = closest_y - self.y
                target_distance = math.sqrt(target_dx ** 2 + target_dy ** 2)
                if target_distance > 0:
                    temp_target_x = self.x + look_ahead_distance * target_dx / target_distance
                    temp_target_y = self.y + look_ahead_distance * target_dy / target_distance

        return temp_target_x, temp_target_y

    def get_closest_path_point(self):
        """获取距离当前位置最近的路径点"""
        if not self.path_points:
            return self.original_target_x, self.original_target_y

        min_distance = float('inf')
        closest_point = self.path_points[0]

        for point in self.path_points:
            distance = math.sqrt((point[0] - self.x) ** 2 + (point[1] - self.y) ** 2)
            if distance < min_distance:
                min_distance = distance
                closest_point = point

        return closest_point[0], closest_point[1]

    def update_temp_targets_after_avoidance(self):
        """避障完成后启动前方临时目标点系统"""
        if not self.returning_to_route:
            return

        # 前方目标点系统不需要预设置，每次动态生成
        print(f"避障完成，启动前方临时目标点系统: 动态生成船舶前方目标点")

    def is_near_original_route(self, threshold=0.01):
        """检查船舶是否接近原始航线"""
        if not self.path_points:
            return False

        closest_x, closest_y = self.get_closest_path_point()
        distance_to_route = math.sqrt((closest_x - self.x) ** 2 + (closest_y - self.y) ** 2)

        # 如果距离原航线很近，认为已经回到原航线
        is_near = distance_to_route < threshold

        if is_near:
            print(f"船舶已接近原航线: 距离={distance_to_route:.4f}, 阈值={threshold:.4f}")

        return is_near

    def update_position(self, dt):
        """更新位置"""
        self.x += self.vx * dt
        self.y += self.vy * dt

        # 记录路径
        self.path_x.append(self.x)
        self.path_y.append(self.y)

        # 更新航向（航海坐标系：0°=正北，顺时针）
        if abs(self.vx) > 0.01 or abs(self.vy) > 0.01:
            # 从速度分量反推航海航向
            # vx = speed * sin(heading), vy = speed * cos(heading)
            # 所以 heading = atan2(vx, vy)
            self.heading = math.atan2(self.vx, self.vy)

        # 更新返回原航线时间跟踪
        if self.returning_to_route:
            if self.return_start_time is None:
                self.return_start_time = 0.0  # 初始化开始时间
            self.return_duration += dt

    def force_heading_to_target(self):
        """强制航向指向最终目标"""
        target_dx = self.original_target_x - self.x
        target_dy = self.original_target_y - self.y
        target_distance = math.sqrt(target_dx ** 2 + target_dy ** 2)
        if target_distance > 0:
            self.heading = math.atan2(target_dx, target_dy)


class LocalPathPlanner:
    """局部路径规划器 - APF算法"""

    def __init__(self):
        # APF参数
        self.k_att = 3.0
        self.k_rep = 25.0
        self.d_goal = 0.003
        self.safe_distance = 0.06

        # 动态障碍物参数
        self.d0 = 4000.0 / METERS_PER_DEGREE  # 动态障碍物斥力圈范围（4000米 ≈ 2.16海里）
        self.min_safe_distance = 0.015  # 动态障碍物最小安全距离（本船禁止进入区域，默认值，实际使用障碍物的min_safe_distance属性）
        self.dynamic_safe_distance = 0.01

        # 静态障碍物参数
        self.static_repulsion_strength = 0.8  # 降低静态障碍物斥力强度，避免过度反应
        self.static_safe_distance = 0.06  # 静态障碍物斥力圈范围
        self.static_decay_factor = 1.5  # 静态障碍物衰减区域因子（1.0~1.5倍d0）
        self.static_early_detection_factor = 1.2  # 提前检测因子（1.2倍d0）

        # 平滑控制参数
        self.velocity_smoothing = 0.12
        self.max_turn_rate = 0.06
        self.min_turn_rate = 0.015

        # 记录历史速度用于平滑
        self.prev_vx = 0.0
        self.prev_vy = 0.0

        # 双重吸引力参数
        self.return_attraction_decay_time = 8.0
        self.initial_route_k_att = 12.0  # 增大原航线吸引力系数，使返回原航线的力度更大
        self.final_route_k_att = 0.0
        self.target_k_att = 8.0  # 增大临时目标点吸引力系数，使返回原航线的力度更大

        # 缓存：航线方向向量（避免重复计算）
        self._route_direction_cache = {}  # 键：own_ship对象ID，值：(route_dir_x, route_dir_y, route_length)

    def attractive_force(self, own_ship):
        """计算吸引力 - 避障时使用临时目标点+原航线吸引力，删除终点吸引力"""
        final_target_distance = math.sqrt((own_ship.original_target_x - own_ship.x) ** 2 +
                                          (own_ship.original_target_y - own_ship.y) ** 2)
        if final_target_distance < self.d_goal:
            return 0.0, 0.0

        if own_ship.avoiding:
            # 避障时：使用临时目标点（沿A*路径）+ 原航线最近点的双重吸引力
            temp_target_x, temp_target_y = own_ship.get_next_temp_target()
            target_dx = temp_target_x - own_ship.x
            target_dy = temp_target_y - own_ship.y
            target_distance = math.sqrt(target_dx ** 2 + target_dy ** 2)

            target_force_magnitude = self.target_k_att * target_distance
            target_fx = target_force_magnitude * target_dx / target_distance if target_distance > 0 else 0
            target_fy = target_force_magnitude * target_dy / target_distance if target_distance > 0 else 0

            # 原航线最近点吸引力
            closest_x, closest_y = own_ship.get_closest_path_point()
            route_dx = closest_x - own_ship.x
            route_dy = closest_y - own_ship.y
            route_distance = math.sqrt(route_dx ** 2 + route_dy ** 2)

            route_fx, route_fy = 0.0, 0.0
            if route_distance > 0.01:
                route_force_magnitude = self.initial_route_k_att * route_distance
                route_fx = route_force_magnitude * route_dx / route_distance
                route_fy = route_force_magnitude * route_dy / route_distance

            total_fx = target_fx + route_fx
            total_fy = target_fy + route_fy
            return total_fx, total_fy

        elif own_ship.returning_to_route:
            if own_ship.is_near_original_route(0.015):
                # 已回到原航线，恢复正常路径跟随
                own_ship.returning_to_route = False
                own_ship.return_start_time = None
                own_ship.return_duration = 0.0
                own_ship.current_temp_target = None
                own_ship.temp_targets = []

                # 使用下一个路径点作为目标（不再使用终点）
                next_path_x, next_path_y = self.get_next_path_point(own_ship)
                target_dx = next_path_x - own_ship.x
                target_dy = next_path_y - own_ship.y
                target_distance = math.sqrt(target_dx ** 2 + target_dy ** 2)

                target_force_magnitude = self.k_att * target_distance
                target_fx = target_force_magnitude * target_dx / target_distance if target_distance > 0 else 0
                target_fy = target_force_magnitude * target_dy / target_distance if target_distance > 0 else 0

                return target_fx, target_fy

            # 返回原航线过程中：使用临时目标点 + 原航线最近点的双重吸引力
            temp_target_x, temp_target_y = own_ship.get_next_temp_target()
            target_dx = temp_target_x - own_ship.x
            target_dy = temp_target_y - own_ship.y
            target_distance = math.sqrt(target_dx ** 2 + target_dy ** 2)

            target_force_magnitude = self.target_k_att * target_distance
            target_fx = target_force_magnitude * target_dx / target_distance if target_distance > 0 else 0
            target_fy = target_force_magnitude * target_dy / target_distance if target_distance > 0 else 0

            closest_x, closest_y = own_ship.get_closest_path_point()
            route_dx = closest_x - own_ship.x
            route_dy = closest_y - own_ship.y
            route_distance = math.sqrt(route_dx ** 2 + route_dy ** 2)

            route_fx, route_fy = 0.0, 0.0
            if route_distance > 0.01:
                route_force_magnitude = self.initial_route_k_att * route_distance
                route_fx = route_force_magnitude * route_dx / route_distance
                route_fy = route_force_magnitude * route_dy / route_distance

            total_fx = target_fx + route_fx
            total_fy = target_fy + route_fy
            return total_fx, total_fy

        else:
            # 正常路径跟随模式：使用下一个路径点
            next_path_x, next_path_y = self.get_next_path_point(own_ship)
            target_dx = next_path_x - own_ship.x
            target_dy = next_path_y - own_ship.y
            target_distance = math.sqrt(target_dx ** 2 + target_dy ** 2)

            target_force_magnitude = self.k_att * target_distance
            target_fx = target_force_magnitude * target_dx / target_distance if target_distance > 0 else 0
            target_fy = target_force_magnitude * target_dy / target_distance if target_distance > 0 else 0
            return target_fx, target_fy

    def get_original_direction(self, own_ship):
        """获取原始航线方向"""
        dx = own_ship.original_target_x - own_ship.start_x
        dy = own_ship.original_target_y - own_ship.start_y
        return math.atan2(dx, dy)

    def get_next_path_point(self, own_ship):
        """获取下一个路径点"""
        if len(own_ship.original_path_x) == 0:
            return own_ship.target_x, own_ship.target_y

        min_distance = float('inf')
        closest_index = own_ship.current_path_index

        for i in range(own_ship.current_path_index, len(own_ship.original_path_x)):
            dx = own_ship.original_path_x[i] - own_ship.x
            dy = own_ship.original_path_y[i] - own_ship.y
            distance = math.sqrt(dx ** 2 + dy ** 2)
            if distance < min_distance:
                min_distance = distance
                closest_index = i

        own_ship.current_path_index = closest_index

        if min_distance < 0.005:
            own_ship.current_path_index = min(closest_index + 1, len(own_ship.original_path_x) - 1)

        look_ahead_distance = 0.02
        target_index = own_ship.current_path_index

        for i in range(own_ship.current_path_index, len(own_ship.original_path_x)):
            dx = own_ship.original_path_x[i] - own_ship.x
            dy = own_ship.original_path_y[i] - own_ship.y
            distance = math.sqrt(dx ** 2 + dy ** 2)
            if distance >= look_ahead_distance:
                target_index = i
                break

        target_index = min(target_index, len(own_ship.original_path_x) - 1)
        return own_ship.original_path_x[target_index], own_ship.original_path_y[target_index]

    def get_route_direction(self, own_ship):
        """获取原始航线方向向量（带缓存优化）"""
        ship_id = id(own_ship)

        # 检查缓存
        if ship_id in self._route_direction_cache:
            return self._route_direction_cache[ship_id]

        # 计算航线方向向量
        route_dx = own_ship.original_target_x - own_ship.start_x
        route_dy = own_ship.original_target_y - own_ship.start_y
        route_length = math.sqrt(route_dx ** 2 + route_dy ** 2)

        if route_length > 0:
            route_dir_x = route_dx / route_length
            route_dir_y = route_dy / route_length
        else:
            route_dir_x = 0.0
            route_dir_y = 1.0  # 默认指向正北
            route_length = 0.0

        # 缓存结果
        result = (route_dir_x, route_dir_y, route_length)
        self._route_direction_cache[ship_id] = result

        return result

    def check_static_obstacle_passed(self, own_ship, obstacle):
        """检查静态障碍物是否已被绕过（优化版）"""
        obstacle_id = obstacle.ship_id

        # 获取航线方向向量（使用缓存）
        route_dir_x, route_dir_y, route_length = self.get_route_direction(own_ship)

        if route_length == 0:
            return False

        # 计算船舶相对于障碍物在航线方向上的投影
        ship_to_obstacle_x = obstacle.x - own_ship.x
        ship_to_obstacle_y = obstacle.y - own_ship.y
        projection = ship_to_obstacle_x * route_dir_x + ship_to_obstacle_y * route_dir_y

        # 如果投影为负或接近0，说明船舶已经在障碍物前方或与障碍物位置持平
        obstacle_passed = projection < 0.005  # 阈值

        return obstacle_passed

    def calculate_static_obstacle_force(self, own_ship, obstacle, effective_distance):
        """计算静态障碍物斥力（优化版，使用改进的衰减函数）"""
        current_d0 = self.static_safe_distance
        decay_zone_max = current_d0 * self.static_decay_factor  # 1.5倍d0

        # 返回时减小斥力倍数
        rep_force_multiplier = 0.1 if own_ship.returning_to_route else 1.0

        # 使用平滑的指数衰减函数，避免急转弯
        if effective_distance < current_d0:
            # 核心区域：使用双曲线斥力 + 指数衰减
            # 双曲线部分提供基础斥力，指数部分提供平滑过渡
            distance_ratio = effective_distance / current_d0

            # 双曲线斥力（传统APF）
            hyperbolic_force = (1.0 / max(effective_distance, 0.001) - 1.0 / current_d0)

            # 指数衰减因子（使力更平滑）
            exp_decay = math.exp(-2.0 * distance_ratio)

            # 组合斥力（降低强度到0.5，避免过度反应）
            force_magnitude = self.k_rep * 0.5 * self.static_repulsion_strength * (
                    hyperbolic_force * 0.6 + exp_decay * 0.4
            ) * rep_force_multiplier

        elif effective_distance < decay_zone_max:
            # 衰减区域：使用平滑的余弦衰减函数
            # ratio从0（在d0边界）到1（在decay_zone_max边界）
            ratio = (effective_distance - current_d0) / (decay_zone_max - current_d0)

            # 使用余弦函数实现平滑衰减（比线性衰减更平滑）
            # cos(0) = 1, cos(π/2) = 0
            fade_factor = math.cos(ratio * math.pi / 2.0)

            # 衰减区域斥力（强度降低到0.3）
            force_magnitude = self.k_rep * 0.3 * self.static_repulsion_strength * fade_factor * rep_force_multiplier
        else:
            # 超出影响区域
            force_magnitude = 0.0

        return force_magnitude

    def repulsive_force(self, own_ship, obstacles, restricted_areas=None):
        """计算障碍物斥力（优化为渐进式避让，减少急转弯）"""
        total_fx = 0.0
        total_fy = 0.0

        for obstacle in obstacles:
            # 当前位置到障碍物的向量
            dx = own_ship.x - obstacle.x
            dy = own_ship.y - obstacle.y
            distance = math.sqrt(dx ** 2 + dy ** 2)

            # 判断是否为动态障碍物
            is_dynamic = isinstance(obstacle, DynamicObstacleShip)

            # 对于动态障碍物，有效距离 = 实际距离 - 障碍物半径 - 最小安全距离（红区）
            # 这样当effective_distance <= 0时，本船已进入红区，必须强制远离
            if is_dynamic:
                min_safe_dist = getattr(obstacle, 'min_safe_distance', self.min_safe_distance)
                effective_distance = distance - obstacle.radius - min_safe_dist
            else:
                # 静态障碍物：使用实际距离减去障碍物半径作为有效距离
                effective_distance = distance - obstacle.radius

            # 检查距离变化趋势（动态和静态障碍物都检查）
            obstacle_id = obstacle.ship_id

            if is_dynamic:
                # ========== 半圆斥力范围判断 ==========
                # 只有在动态船前方半圆范围内的本船才会受到斥力
                # 以动态船的航向为正北方向

                # 计算动态障碍船的航向向量（航海坐标系：0°=正北）
                heading_x = math.sin(obstacle.heading)  # 东方向分量
                heading_y = math.cos(obstacle.heading)  # 北方向分量

                # 计算从障碍船指向本船的向量
                to_ship_x = dx  # 已经是 own_ship.x - obstacle.x
                to_ship_y = dy  # 已经是 own_ship.y - obstacle.y

                # 计算点积（判断本船是否在障碍船前方）
                dot_product = to_ship_x * heading_x + to_ship_y * heading_y

                # 如果点积 <= 0，说明本船在障碍船的后方（后半圆），不施加斥力
                if dot_product <= 0:
                    print(f"动态障碍物{obstacle_id}: 本船在后半圆范围外，不施加斥力 (点积={dot_product:.4f})")
                    # 更新距离记录（即使不施加斥力也要更新）
                    own_ship.prev_dynamic_obstacle_distances[obstacle_id] = effective_distance
                    continue  # 跳过此障碍物，不施加斥力

                # 本船在前半圆范围内，继续计算斥力
                print(f"动态障碍物{obstacle_id}: 本船在前半圆范围内，施加斥力 (点积={dot_product:.4f})")

                # 动态障碍物距离变化判断
                # 获取上一帧的距离
                prev_distance = own_ship.prev_dynamic_obstacle_distances.get(obstacle_id, None)

                # 计算距离变化
                if prev_distance is not None:
                    distance_change = effective_distance - prev_distance
                    is_moving_away = distance_change > 0.0001  # 距离在增大（正在远离）

                    # 如果距离在增大且已经超过安全距离，大幅减少斥力或不施加斥力
                    if is_moving_away and effective_distance > self.dynamic_safe_distance:
                        print(
                            f"动态障碍物{obstacle_id}: 正在远离且距离安全 (距离={effective_distance:.4f}, 变化={distance_change:.4f}), 不施加斥力")
                        # 更新距离记录
                        own_ship.prev_dynamic_obstacle_distances[obstacle_id] = effective_distance
                        continue  # 跳过此障碍物，不施加斥力
                    elif is_moving_away:
                        print(
                            f"动态障碍物{obstacle_id}: 正在远离 (距离={effective_distance:.4f}, 变化={distance_change:.4f})")
                else:
                    # 第一次检测到此障碍物
                    is_moving_away = False

                # 更新距离记录
                own_ship.prev_dynamic_obstacle_distances[obstacle_id] = effective_distance
            else:
                # 静态障碍物距离变化判断和位置持平判断（优化版）
                # 获取上一帧的距离
                prev_distance = own_ship.prev_static_obstacle_distances.get(obstacle_id, None)

                # 使用优化的方法检查是否已绕过障碍物
                obstacle_passed = self.check_static_obstacle_passed(own_ship, obstacle)

                if obstacle_passed and not own_ship.static_obstacle_passed.get(obstacle_id, False):
                    print(f"静态障碍物{obstacle_id}: 船舶已与障碍物位置持平！启动返回原航线机制")
                    own_ship.static_obstacle_passed[obstacle_id] = True

                    # 在避障过程中启动返回原航线机制
                    if not own_ship.returning_to_route:
                        own_ship.returning_to_route = True
                        own_ship.path_following = True
                        own_ship.return_start_time = 0.0
                        own_ship.return_duration = 0.0
                        own_ship.update_temp_targets_after_avoidance()
                        print(f"静态障碍物避障过程中：船舶已绕过障碍物{obstacle_id}，启动临时目标点系统引导回原航线")

                # 如果已经绕过障碍物，减弱或取消斥力
                if obstacle_passed:
                    print(f"静态障碍物{obstacle_id}: 已绕过障碍物, 不施加斥力")
                    # 更新距离记录
                    own_ship.prev_static_obstacle_distances[obstacle_id] = effective_distance
                    continue  # 跳过此障碍物，不施加斥力

                # 计算距离变化
                if prev_distance is not None:
                    distance_change = effective_distance - prev_distance
                    is_moving_away = distance_change > 0.0001  # 距离在增大（正在远离）

                    # 如果距离在增大且已经超过安全距离阈值，不施加斥力
                    safe_threshold = self.static_safe_distance * self.static_early_detection_factor
                    if is_moving_away and effective_distance > safe_threshold:
                        print(
                            f"静态障碍物{obstacle_id}: 正在远离且距离安全 (距离={effective_distance:.4f}, 变化={distance_change:.4f}), 不施加斥力")
                        # 更新距离记录
                        own_ship.prev_static_obstacle_distances[obstacle_id] = effective_distance
                        continue  # 跳过此障碍物，不施加斥力
                    elif is_moving_away:
                        print(
                            f"静态障碍物{obstacle_id}: 正在远离 (距离={effective_distance:.4f}, 变化={distance_change:.4f})")
                else:
                    # 第一次检测到此障碍物
                    is_moving_away = False

                # 更新距离记录
                own_ship.prev_static_obstacle_distances[obstacle_id] = effective_distance

            # 根据障碍物类型选择不同的参数
            if is_dynamic:
                # 最小安全距离（禁止进入区域，红区半径）
                min_safe_dist = getattr(obstacle, 'min_safe_distance', self.min_safe_distance)
                # 斥力圈范围从红区边界算起（d0是从障碍物边界算起，但effective_distance已经减去了min_safe_dist）
                # 所以current_d0应该等于d0（因为effective_distance已经相对于红区边界了）
                current_d0 = self.d0
                # 动态障碍物：提前检测区域（边界外10%范围），提前开始避让
                early_detection_distance = current_d0 * 1.1  # 斥力圈边界外10%
            else:
                # 静态障碍物使用与禁航区相同的参数
                current_d0 = self.static_safe_distance
                early_detection_distance = current_d0
                min_safe_dist = None

            # 渐进式避让：提前开始避让，避免急转弯
            # 对于动态障碍物，在接近边界时就开始响应
            should_apply_force = False
            if is_dynamic:
                # 检查是否进入最小安全距离（禁止进入区域）
                # effective_distance已经减去了min_safe_dist，所以<=0表示进入红区
                if effective_distance <= 0:
                    # 进入最小安全距离（红区），使用极强斥力禁止进入
                    own_ship.avoiding = True
                    should_apply_force = True
                    actual_distance = distance - obstacle.radius
                    print(
                        f"警告: 本船进入动态障碍物{obstacle_id}的红区（最小安全距离）！实际距离={actual_distance:.4f}, 最小安全距离={min_safe_dist:.4f}, 有效距离={effective_distance:.4f}")
                elif effective_distance < early_detection_distance and effective_distance > 0.001:
                    # 立即标记为避让状态（提前响应）
                    own_ship.avoiding = True
                    should_apply_force = True

                    # 如果在边界外，使用轻度斥力提前引导
                    if effective_distance > current_d0:
                        # 边界外：使用轻度斥力，提前引导避让
                        boundary_distance = effective_distance - current_d0
                        boundary_ratio = boundary_distance / (early_detection_distance - current_d0)
                        # 边界外时，斥力逐渐增加
                        early_force_factor = 0.3 * (1.0 - boundary_ratio)  # 从0.3到0
                    else:
                        early_force_factor = 1.0  # 边界内使用完整斥力
            elif not is_dynamic:
                # 静态障碍物：在斥力范围内或衰减区域内都需要应用力
                # 使用更早的检测距离（1.2倍d0），提前开始避让
                early_detection_distance = current_d0 * self.static_early_detection_factor
                if effective_distance < current_d0 * self.static_decay_factor and effective_distance > 0.001:
                    own_ship.avoiding = True
                    should_apply_force = True
                    # 提前检测阶段（在边界外）给予轻度斥力
                    if effective_distance > current_d0:
                        boundary_distance = effective_distance - current_d0
                        boundary_ratio = boundary_distance / (early_detection_distance - current_d0)
                        early_force_factor = max(0.0, 1.0 - boundary_ratio)  # 从1递减到0
                    else:
                        early_force_factor = 1.0

            if should_apply_force:
                obstacle_type = "动态障碍物" if is_dynamic else "静态障碍物"
                if is_dynamic and effective_distance > current_d0:
                    print(
                        f"提前检测到{obstacle_type}: 距离={distance:.4f}, 有效距离={effective_distance:.4f}, "
                        f"斥力范围={current_d0:.4f}, 提前避让区域")
                else:
                    print(
                        f"检测到{obstacle_type}: 距离={distance:.4f}, 有效距离={effective_distance:.4f}, 斥力范围={current_d0:.4f}")

                # 如果正在返回原航线，大幅减小斥力（但最小安全距离的斥力不受影响）
                rep_force_multiplier = 1.0
                if own_ship.returning_to_route:
                    rep_force_multiplier = 0.1  # 返回期间斥力减小到10%

                # 根据障碍物类型使用不同的斥力计算策略
                if is_dynamic:
                    # 检查是否进入最小安全距离（禁止进入区域，无论何时都保持极强斥力）
                    # effective_distance已经减去了min_safe_dist，所以<=0表示进入红区
                    if effective_distance <= 0:
                        # 进入最小安全距离（红区），使用极强斥力禁止进入（比正常斥力强10倍）
                        # 最小安全距离的斥力不受返回原航线的影响，必须强制禁止进入
                        # 使用一个小的正数避免除零错误，并确保极强斥力
                        safe_effective_dist = max(abs(effective_distance), 0.001)
                        force_magnitude = self.k_rep * 10.0 * (1.0 / safe_effective_dist)
                        print(
                            f"极强斥力：禁止进入红区（最小安全距离），有效距离={effective_distance:.4f}, 斥力={force_magnitude:.4f}")
                    elif effective_distance <= current_d0:
                        # 动态障碍物：在斥力范围内使用强斥力
                        force_magnitude = self.k_rep * 1.0 * (
                                1.0 / effective_distance - 1.0 / current_d0) * rep_force_multiplier
                    else:
                        # 动态障碍物：在边界外使用提前避让的轻度斥力
                        # 使用线性斥力，在边界处从0开始，边界外逐渐增加
                        boundary_ratio = (effective_distance - current_d0) / (early_detection_distance - current_d0)
                        early_force_magnitude = self.k_rep * 0.3 * (1.0 - boundary_ratio) * rep_force_multiplier
                        force_magnitude = early_force_magnitude

                    # 考虑相对运动趋势 - 进一步减少大幅度偏离
                    current_speed = math.sqrt(own_ship.vx ** 2 + own_ship.vy ** 2)
                    if current_speed > 0.05:  # 降低速度阈值
                        # 如果本船正朝向障碍物运动，轻微增强斥力
                        vel_to_obstacle = (dx * own_ship.vx + dy * own_ship.vy) / (distance * current_speed)
                        if vel_to_obstacle < -0.05:  # 降低阈值，更早响应
                            force_magnitude *= (1.2 + 0.2 * abs(vel_to_obstacle))
                else:
                    # 静态障碍物：使用优化的斥力计算方法
                    decay_zone_max = current_d0 * self.static_decay_factor
                    if effective_distance < decay_zone_max and effective_distance > 0.001:
                        own_ship.avoiding = True
                        # 使用优化的斥力计算方法（包含平滑的指数和余弦衰减）
                        force_magnitude = self.calculate_static_obstacle_force(own_ship, obstacle, effective_distance)
                    else:
                        # 超出影响区域 — 无斥力
                        force_magnitude = 0.0

                    print(f"[Optimized Static Avoidance] ID={obstacle.ship_id}, "
                          f"dist={effective_distance:.4f}, d0={current_d0:.4f}, "
                          f"decay_zone={decay_zone_max:.4f}, F_mag={force_magnitude:.4f}")

                # 计算斥力方向
                if is_dynamic:
                    # 如果进入最小安全距离（红区），使用直接远离方向（最紧急情况）
                    # effective_distance已经减去了min_safe_dist，所以<=0表示进入红区
                    if effective_distance <= 0:
                        # 计算本船到障碍船的方向向量（从障碍船指向本船）
                        to_ship_dx = own_ship.x - obstacle.x  # 东方向
                        to_ship_dy = own_ship.y - obstacle.y  # 北方向
                        to_ship_distance = math.sqrt(to_ship_dx ** 2 + to_ship_dy ** 2)
                        # 归一化方向向量（从障碍物指向本船，即远离方向）
                        if to_ship_distance > 0.001:
                            fx = force_magnitude * to_ship_dx / to_ship_distance
                            fy = force_magnitude * to_ship_dy / to_ship_distance
                        else:
                            # 距离太近，使用默认远离方向（正北）
                            fx = 0.0
                            fy = force_magnitude
                        print(f"最小安全距离内：使用直接远离方向")
                    elif effective_distance > 0:
                        # Vector from obstacle → own ship
                        rel_dx = own_ship.x - obstacle.x
                        rel_dy = own_ship.y - obstacle.y
                        rel_distance = math.sqrt(rel_dx ** 2 + rel_dy ** 2)

                        # Obstacle heading (radians)
                        obs_heading = obstacle.heading

                        # Normalize direction vectors
                        obs_dir_x = math.sin(obs_heading)
                        obs_dir_y = math.cos(obs_heading)
                        to_ship_dir_x = rel_dx / rel_distance
                        to_ship_dir_y = rel_dy / rel_distance

                        # Cross product → determines left/right side
                        cross = obs_dir_x * to_ship_dir_y - obs_dir_y * to_ship_dir_x
                        # Dot product → determines front/back position
                        dot = obs_dir_x * to_ship_dir_x + obs_dir_y * to_ship_dir_y

                        # Always aim behind obstacle (stern), not just away
                        stern_heading = obs_heading + math.pi
                        # Offset 20° to pass on the correct side (left/right)
                        offset = math.copysign(math.radians(20), cross)
                        target_heading = stern_heading + offset

                        # Normalize angle to [0, 2π]
                        if target_heading > 2 * math.pi:
                            target_heading -= 2 * math.pi
                        elif target_heading < 0:
                            target_heading += 2 * math.pi

                        # Compute blended direction (repulsion + steering)
                        target_dir_x = math.sin(target_heading)
                        target_dir_y = math.cos(target_heading)

                        # Mix repulsion and bypass direction (60% away, 40% toward stern)
                        blend_ratio = 0.6
                        fx = force_magnitude * (blend_ratio * (dx / distance) + (1 - blend_ratio) * target_dir_x)
                        fy = force_magnitude * (blend_ratio * (dy / distance) + (1 - blend_ratio) * target_dir_y)

                        print(
                            f"[Dynamic Stern Bypass] Ship={obstacle.ship_id}, side={'left' if cross > 0 else 'right'}, "
                            f"target_heading={math.degrees(target_heading):.1f}°, dist={rel_distance:.4f}")
                else:
                    # 静态障碍物：使用传统斥力（远离障碍物），力度更大
                    fx = force_magnitude * dx / distance
                    fy = force_magnitude * dy / distance

                total_fx += fx
                total_fy += fy

        # 计算禁航区斥力
        if restricted_areas:
            for area in restricted_areas:
                fx, fy = self.restricted_area_repulsive_force(own_ship, area)
                total_fx += fx
                total_fy += fy

        obstacle_danger = False
        for obs in obstacles:
            obs_distance = own_ship.distance_to_obstacle(obs) - obs.radius
            is_obs_dynamic = isinstance(obs, DynamicObstacleShip)
            if is_obs_dynamic:
                # 动态障碍物：需要考虑红区和斥力圈
                min_safe_dist = getattr(obs, 'min_safe_distance', self.min_safe_distance)
                # 有效距离 = 实际距离 - 障碍物半径 - 红区半径
                effective_obs_distance = obs_distance - min_safe_dist
                # 检测距离是斥力圈范围（从红区边界算起）
                detection_distance = self.d0
                # 如果有效距离小于斥力圈范围，说明还在危险范围内
                if effective_obs_distance < detection_distance:
                    obstacle_danger = True
                    break
            else:
                # 静态障碍物：使用静态安全距离（包括衰减区域 1.5×d0）
                # 因为衰减区域（1.0×d0 ~ 1.5×d0）仍会施加衰减的斥力，应该算作危险范围
                detection_distance = self.static_safe_distance * 1.5  # 包括完整衰减区域（1.5×d0）
                if obs_distance < detection_distance:
                    obstacle_danger = True
                    break
        restricted_danger = False

        if restricted_areas:
            for area in restricted_areas:
                if isinstance(area, PolygonRestrictedArea):
                    # 多边形禁航区：检查是否在内部或接近边界
                    is_inside = area.point_in_polygon(own_ship.x, own_ship.y)
                    if is_inside:
                        restricted_danger = True
                        break
                    distance_to_boundary = area.distance_to_edge(own_ship.x, own_ship.y)
                    if distance_to_boundary < area.safe_distance:
                        restricted_danger = True
                        break
                else:
                    # 矩形禁航区（原有逻辑）
                    distance_to_boundary = self.distance_to_rectangle(own_ship.x, own_ship.y,
                                                                      area.x_min, area.x_max,
                                                                      area.y_min, area.y_max)
                    if distance_to_boundary < area.safe_distance:
                        restricted_danger = True
                        break

        # 如果没有障碍物和禁航区在危险范围内，逐渐取消避让状态并开始返回原航线
        if not obstacle_danger and not restricted_danger:
            # 检查静态障碍物是否在衰减区域外（>1.5×d0），此时可以逐渐恢复
            static_obstacle_outside_decay = True
            for obs in obstacles:
                if not isinstance(obs, DynamicObstacleShip):
                    obs_distance = own_ship.distance_to_obstacle(obs) - obs.radius
                    # 静态障碍物的衰减区域是1.5×d0（即static_safe_distance * 1.5）
                    decay_zone_distance = self.static_safe_distance * 1.5
                    if obs_distance < decay_zone_distance:
                        static_obstacle_outside_decay = False
                        break

            # 只有当所有静态障碍物都在衰减区域外时，才逐渐取消避让状态
            if static_obstacle_outside_decay:
                if own_ship.avoiding:  # 只在状态改变时打印
                    min_dist = min(own_ship.distance_to_obstacle(obs) for obs in obstacles) if obstacles else float(
                        'inf')
                    print(
                        f"避让结束: 位置({own_ship.x:.3f}, {own_ship.y:.3f}), 距离障碍物最近距离: {min_dist:.3f}")
                    # 逐渐开始返回原航线，启动临时目标点系统
                    # 不立即重置avoiding状态，让吸引力逐渐恢复主导地位
                    own_ship.returning_to_route = True
                    own_ship.path_following = True
                    # 重置返回时间跟踪
                    own_ship.return_start_time = 0.0
                    own_ship.return_duration = 0.0
                    # 立即初始化并更新临时目标点系统，确保连续吸引力
                    own_ship.initialize_temp_targets()
                    own_ship.update_temp_targets_after_avoidance()
                    print(f"避障结束，启动临时目标点系统引导回原航线（吸引力逐渐恢复主导）")
                # 逐渐取消avoiding状态（吸引力将逐渐占据主导）
                own_ship.avoiding = False
        else:
            # 如果仍在危险范围内，确保不在返回原航线状态（避免冲突）
            if own_ship.returning_to_route and own_ship.avoiding:
                # 仍在避让中，暂时取消返回状态（优先避让）
                own_ship.returning_to_route = False
                print(f"仍在避让中，暂停返回原航线状态")

        return total_fx, total_fy

    def restricted_area_repulsive_force(self, own_ship, restricted_area):
        """计算禁航区斥力（支持矩形和多边形）"""
        # 根据禁航区类型计算距离和斥力
        if isinstance(restricted_area, PolygonRestrictedArea):
            # 多边形禁航区处理
            return self._polygon_restricted_area_force(own_ship, restricted_area)
        else:
            # 矩形禁航区处理（原有逻辑）
            return self._rectangle_restricted_area_force(own_ship, restricted_area)

    def _polygon_restricted_area_force(self, own_ship, restricted_area):
        """计算多边形禁航区的斥力"""
        # 判断是否在多边形内
        is_inside = restricted_area.point_in_polygon(own_ship.x, own_ship.y)

        if is_inside:
            # 在禁航区内，使用强斥力推向边界
            dx_to_center = own_ship.x - restricted_area.center_x
            dy_to_center = own_ship.y - restricted_area.center_y
            distance_to_center = math.sqrt(dx_to_center ** 2 + dy_to_center ** 2)

            force_magnitude = self.k_rep * 3.0 * restricted_area.repulsion_strength
            # 朝向禁航区中心的反方向（推离禁航区）
            if distance_to_center > 0.001:
                fx = force_magnitude * dx_to_center / distance_to_center
                fy = force_magnitude * dy_to_center / distance_to_center
            else:
                # 如果正好在中心，向北推
                fx = 0.0
                fy = force_magnitude
            return fx, fy

        # 计算到多边形边界的最短距离
        distance_to_boundary = restricted_area.distance_to_edge(own_ship.x, own_ship.y)

        # 只在接近安全距离时产生斥力
        safe_distance = restricted_area.safe_distance
        if distance_to_boundary < safe_distance and distance_to_boundary > 0.001:
            own_ship.avoiding = True

            # 计算斥力大小（距离越近，斥力越大）
            force_magnitude = self.k_rep * (
                        1.0 / distance_to_boundary - 1.0 / safe_distance) * restricted_area.repulsion_strength

            # 计算斥力方向：从最近边界点指向船舶
            # 通过微小偏移来估算梯度方向
            epsilon = 0.0001
            dist_x_plus = restricted_area.distance_to_edge(own_ship.x + epsilon, own_ship.y)
            dist_y_plus = restricted_area.distance_to_edge(own_ship.x, own_ship.y + epsilon)

            # 梯度方向（距离增加的方向）
            grad_x = (dist_x_plus - distance_to_boundary) / epsilon
            grad_y = (dist_y_plus - distance_to_boundary) / epsilon
            grad_magnitude = math.sqrt(grad_x ** 2 + grad_y ** 2)

            if grad_magnitude > 0.001:
                fx = force_magnitude * grad_x / grad_magnitude
                fy = force_magnitude * grad_y / grad_magnitude
            else:
                # 如果无法计算梯度，使用从中心指向船舶的方向
                dx_to_center = own_ship.x - restricted_area.center_x
                dy_to_center = own_ship.y - restricted_area.center_y
                center_dist = math.sqrt(dx_to_center ** 2 + dy_to_center ** 2)
                if center_dist > 0.001:
                    fx = force_magnitude * dx_to_center / center_dist
                    fy = force_magnitude * dy_to_center / center_dist
                else:
                    fx = 0.0
                    fy = force_magnitude

            return fx, fy

        return 0.0, 0.0

    def _rectangle_restricted_area_force(self, own_ship, restricted_area):
        """计算矩形禁航区的斥力（原有逻辑）"""
        # 计算到禁航区边界的最短距离
        distance_to_boundary = self.distance_to_rectangle(own_ship.x, own_ship.y,
                                                          restricted_area.x_min, restricted_area.x_max,
                                                          restricted_area.y_min, restricted_area.y_max)

        # 如果船舶在禁航区内，使用强斥力
        if (restricted_area.x_min <= own_ship.x <= restricted_area.x_max and
                restricted_area.y_min <= own_ship.y <= restricted_area.y_max):
            # 在禁航区内，使用强斥力
            dx_to_center = own_ship.x - restricted_area.center_x
            dy_to_center = own_ship.y - restricted_area.center_y
            distance_to_center = math.sqrt(dx_to_center ** 2 + dy_to_center ** 2)

            force_magnitude = self.k_rep * 3.0 * restricted_area.repulsion_strength
            # 朝向禁航区中心的反方向
            fx = -force_magnitude * dx_to_center / max(distance_to_center, 0.001)
            fy = -force_magnitude * dy_to_center / max(distance_to_center, 0.001)
            return fx, fy

        # 只在接近安全距离时产生轻微斥力
        safe_distance = restricted_area.safe_distance
        if distance_to_boundary < safe_distance and distance_to_boundary > 0.001:
            own_ship.avoiding = True

            # 计算斥力方向（从禁航区边界指向船舶）
            closest_x, closest_y = self.closest_point_on_rectangle(own_ship.x, own_ship.y,
                                                                   restricted_area.x_min, restricted_area.x_max,
                                                                   restricted_area.y_min, restricted_area.y_max)

            dx = own_ship.x - closest_x
            dy = own_ship.y - closest_y
            distance = math.sqrt(dx ** 2 + dy ** 2)

            if distance > 0.001:
                # 简单的线性斥力，只在安全距离内生效
                force_magnitude = self.k_rep * 0.5 * restricted_area.repulsion_strength * (
                        1.0 - distance_to_boundary / safe_distance)

                fx = force_magnitude * dx / distance
                fy = force_magnitude * dy / distance
                return fx, fy

        return 0.0, 0.0

    def distance_to_rectangle(self, x, y, x_min, x_max, y_min, y_max):
        """计算点到矩形的最短距离"""
        # 如果点在矩形内，距离为0
        if x_min <= x <= x_max and y_min <= y <= y_max:
            return 0.0

        # 计算到矩形边界的最短距离
        dx = max(0, max(x_min - x, x - x_max))
        dy = max(0, max(y_min - y, y - y_max))

        return math.sqrt(dx ** 2 + dy ** 2)

    def closest_point_on_rectangle(self, x, y, x_min, x_max, y_min, y_max):
        """找到矩形边界上距离点最近的点"""
        # 将点坐标限制在矩形边界内
        closest_x = max(x_min, min(x_max, x))
        closest_y = max(y_min, min(y_max, y))

        return closest_x, closest_y

    def has_obstacle_in_danger_zone(self, own_ship, obstacles, restricted_areas=None):
        """检测是否有障碍物或禁航区在危险范围内"""
        # 检查动态障碍物
        for obstacle in obstacles:
            if isinstance(obstacle, DynamicObstacleShip):
                distance = own_ship.distance_to_obstacle(obstacle) - obstacle.radius
                min_safe_dist = getattr(obstacle, 'min_safe_distance', self.min_safe_distance)
                effective_distance = distance - min_safe_dist
                # 如果有效距离小于斥力圈范围，说明在危险范围内
                if effective_distance < self.d0:
                    return True
            else:
                # 静态障碍物：检查是否在衰减区域内（1.5×d0）
                distance = own_ship.distance_to_obstacle(obstacle) - obstacle.radius
                decay_zone_distance = self.static_safe_distance * 1.5
                if distance < decay_zone_distance:
                    return True

        # 检查禁航区
        if restricted_areas:
            for area in restricted_areas:
                if isinstance(area, PolygonRestrictedArea):
                    is_inside = area.point_in_polygon(own_ship.x, own_ship.y)
                    if is_inside:
                        return True
                    distance_to_boundary = area.distance_to_edge(own_ship.x, own_ship.y)
                    if distance_to_boundary < area.safe_distance:
                        return True
                else:
                    # 矩形禁航区
                    if (area.x_min <= own_ship.x <= area.x_max and
                            area.y_min <= own_ship.y <= area.y_max):
                        return True
                    distance_to_boundary = self.distance_to_rectangle(
                        own_ship.x, own_ship.y,
                        area.x_min, area.x_max,
                        area.y_min, area.y_max
                    )
                    if distance_to_boundary < area.safe_distance:
                        return True

        return False

    def calculate_path_following_velocity(self, own_ship):
        """计算纯路径跟随速度（无障碍物时使用）"""
        # 获取下一个路径点
        next_path_x, next_path_y = self.get_next_path_point(own_ship)

        # 计算到路径点的方向
        dx = next_path_x - own_ship.x
        dy = next_path_y - own_ship.y
        distance = math.sqrt(dx ** 2 + dy ** 2)

        if distance < 0.001:
            # 已经到达路径点，使用最大速度朝向最终目标
            dx = own_ship.original_target_x - own_ship.x
            dy = own_ship.original_target_y - own_ship.y
            distance = math.sqrt(dx ** 2 + dy ** 2)
            if distance < 0.001:
                return 0.0, 0.0

        # 归一化方向向量
        if distance > 0.001:
            dir_x = dx / distance
            dir_y = dy / distance
        else:
            return 0.0, 0.0

        # 使用最大速度跟随路径
        vx = own_ship.max_speed * dir_x
        vy = own_ship.max_speed * dir_y

        return vx, vy

    def calculate_velocity(self, own_ship, obstacles, restricted_areas=None):
        """计算合成速度（加入平滑控制）"""
        # 首先检查是否到达终点，如果是则所有力都为0
        target_distance = math.sqrt((own_ship.original_target_x - own_ship.x) ** 2 +
                                    (own_ship.original_target_y - own_ship.y) ** 2)
        if target_distance < self.d_goal:
            print(f"船舶已到达终点，所有力降为0")
            return 0.0, 0.0

        # 检测是否有障碍物在危险范围内
        has_obstacle = self.has_obstacle_in_danger_zone(own_ship, obstacles, restricted_areas)

        # 如果没有障碍物，使用纯路径跟随模式
        if not has_obstacle:
            # 如果之前正在避让，现在障碍物已离开，启动返回原航线机制
            if own_ship.avoiding:
                own_ship.avoiding = False
                # 启动返回原航线机制
                own_ship.returning_to_route = True
                own_ship.path_following = True
                own_ship.return_start_time = 0.0
                own_ship.return_duration = 0.0
                own_ship.initialize_temp_targets()
                own_ship.update_temp_targets_after_avoidance()
                print("避碰完成，启动返回原航线机制")

            # 如果正在返回原航线，检查是否已回到原航线
            if own_ship.returning_to_route:
                if own_ship.is_near_original_route(0.015):
                    own_ship.returning_to_route = False
                    own_ship.return_start_time = None
                    own_ship.return_duration = 0.0
                    own_ship.current_temp_target = None
                    own_ship.temp_targets = []
                    print("已回到原航线，恢复正常路径跟随")
                    # 恢复正常路径跟随，继续执行下面的正常路径跟随代码
                else:
                    # 还在返回原航线过程中，使用临时目标点引导
                    temp_target_x, temp_target_y = own_ship.get_next_temp_target()
                    dx = temp_target_x - own_ship.x
                    dy = temp_target_y - own_ship.y
                    distance = math.sqrt(dx ** 2 + dy ** 2)
                    if distance > 0.001:
                        dir_x = dx / distance
                        dir_y = dy / distance
                        vx = own_ship.max_speed * dir_x
                        vy = own_ship.max_speed * dir_y
                    else:
                        vx, vy = self.calculate_path_following_velocity(own_ship)

                    # 应用速度平滑
                    smooth_vx = self.prev_vx + self.velocity_smoothing * (vx - self.prev_vx)
                    smooth_vy = self.prev_vy + self.velocity_smoothing * (vy - self.prev_vy)

                    # 更新历史速度
                    self.prev_vx = smooth_vx
                    self.prev_vy = smooth_vy

                    return smooth_vx, smooth_vy

            # 正常路径跟随模式（无障碍物且不在返回原航线）
            vx, vy = self.calculate_path_following_velocity(own_ship)

            # 应用速度平滑
            smooth_vx = self.prev_vx + self.velocity_smoothing * (vx - self.prev_vx)
            smooth_vy = self.prev_vy + self.velocity_smoothing * (vy - self.prev_vy)

            # 更新历史速度
            self.prev_vx = smooth_vx
            self.prev_vy = smooth_vy

            return smooth_vx, smooth_vy

        # 有障碍物，使用APF避碰模式
        # 标记为避让状态
        if not own_ship.avoiding:
            own_ship.avoiding = True
            # 初始化临时目标点系统，用于引导船舶沿A*路径回到原航线
            own_ship.initialize_temp_targets()
            print("检测到障碍物，启动APF避碰模式，使用临时目标点引导返回原航线")

        f_att_x, f_att_y = self.attractive_force(own_ship)
        f_rep_x, f_rep_y = self.repulsive_force(own_ship, obstacles, restricted_areas)

        # 合力
        total_fx = f_att_x + f_rep_x
        total_fy = f_att_y + f_rep_y

        # 如果合力为零，给船舶一个朝向路径点的最小速度
        force_magnitude = math.sqrt(total_fx ** 2 + total_fy ** 2)
        if force_magnitude < 0.01:  # 如果合力太小
            # 优先使用路径点，如果没有路径点则使用临时目标点
            if own_ship.path_points:
                next_path_x, next_path_y = self.get_next_path_point(own_ship)
                dx = next_path_x - own_ship.x
                dy = next_path_y - own_ship.y
            else:
                # 使用临时目标点
                temp_target_x, temp_target_y = own_ship.get_next_temp_target()
                dx = temp_target_x - own_ship.x
                dy = temp_target_y - own_ship.y

            target_distance = math.sqrt(dx ** 2 + dy ** 2)
            if target_distance > 0.01:  # 如果还没到达目标
                total_fx = own_ship.max_speed * 0.3 * dx / target_distance
                total_fy = own_ship.max_speed * 0.3 * dy / target_distance
            else:
                # 如果已经到达目标，停止运动
                total_fx = 0.0
                total_fy = 0.0

        # 检查是否需要对动态障碍物减速
        speed_reduction_factor = 1.0
        for obstacle in obstacles:
            if isinstance(obstacle, DynamicObstacleShip):
                # 计算到动态障碍物的距离
                dx_obs = own_ship.x - obstacle.x
                dy_obs = own_ship.y - obstacle.y
                distance_to_obstacle = math.sqrt(dx_obs ** 2 + dy_obs ** 2)
                effective_distance = distance_to_obstacle - obstacle.radius

                # 如果在斥力范围内，进行减速
                if effective_distance < self.d0:
                    # 根据距离计算减速系数：距离越近，速度越慢
                    # 在边界处减速到60%，在最近处减速到30%
                    distance_ratio = effective_distance / self.d0
                    current_reduction = 0.3 + 0.3 * distance_ratio  # 从0.3到0.6
                    speed_reduction_factor = min(speed_reduction_factor, current_reduction)
                    print(f"动态障碍物减速: 距离={effective_distance:.4f}, 减速系数={current_reduction:.2f}")

        # 限制最大速度（考虑减速系数）
        max_speed_with_reduction = own_ship.max_speed * speed_reduction_factor
        force_magnitude = math.sqrt(total_fx ** 2 + total_fy ** 2)
        if force_magnitude > max_speed_with_reduction:
            total_fx = total_fx / force_magnitude * max_speed_with_reduction
            total_fy = total_fy / force_magnitude * max_speed_with_reduction

        if speed_reduction_factor < 1.0:
            print(f"应用减速: 原最大速度={own_ship.max_speed:.4f}, 减速后={max_speed_with_reduction:.4f}")

        # 速度平滑处理
        smooth_vx = self.prev_vx + self.velocity_smoothing * (total_fx - self.prev_vx)
        smooth_vy = self.prev_vy + self.velocity_smoothing * (total_fy - self.prev_vy)

        # 优化转向率控制 - 更符合实际操船动作
        # 从速度分量计算当前航向（航海坐标系）
        current_heading = math.atan2(smooth_vx, smooth_vy)
        heading_diff = current_heading - own_ship.heading

        # 处理角度跳跃
        if heading_diff > math.pi:
            heading_diff -= 2 * math.pi
        elif heading_diff < -math.pi:
            heading_diff += 2 * math.pi

        # 渐进式转向率限制 - 根据转向角度动态调整
        turn_angle = abs(heading_diff)
        if turn_angle > 0.1:  # 需要较大转向时
            # 根据转向角度动态调整最大转向率
            dynamic_max_turn_rate = self.max_turn_rate * (1.0 - 0.3 * min(turn_angle / math.pi, 1.0))
        else:  # 小角度调整时
            dynamic_max_turn_rate = self.max_turn_rate

        # 应用动态转向率限制（航海坐标系）
        if abs(heading_diff) > dynamic_max_turn_rate:
            limited_heading = own_ship.heading + math.copysign(dynamic_max_turn_rate, heading_diff)
            speed = math.sqrt(smooth_vx ** 2 + smooth_vy ** 2)
            smooth_vx = speed * math.sin(limited_heading)
            smooth_vy = speed * math.cos(limited_heading)
        elif abs(heading_diff) > self.min_turn_rate:
            # 确保最小转向率，避免过度平滑
            limited_heading = own_ship.heading + math.copysign(self.min_turn_rate, heading_diff)
            speed = math.sqrt(smooth_vx ** 2 + smooth_vy ** 2)
            smooth_vx = speed * math.sin(limited_heading)
            smooth_vy = speed * math.cos(limited_heading)

        # 动态避障转向减速机制：在避让动态障碍物并转向时，减速到0.03
        if own_ship.avoiding:
            # 检查是否在避让动态障碍物
            is_avoiding_dynamic = False
            for obstacle in obstacles:
                if isinstance(obstacle, DynamicObstacleShip):
                    # 计算到动态障碍物的距离
                    dx_obs = own_ship.x - obstacle.x
                    dy_obs = own_ship.y - obstacle.y
                    distance_to_obstacle = math.sqrt(dx_obs ** 2 + dy_obs ** 2)
                    effective_distance = distance_to_obstacle - obstacle.radius

                    # 如果在斥力范围内，说明正在避让此动态障碍物
                    if effective_distance < self.d0:
                        is_avoiding_dynamic = True
                        break

            # 如果正在避让动态障碍物且有转向动作
            if is_avoiding_dynamic and turn_angle > 0.01:  # 转向角度大于0.01弧度（约0.57度）
                # 计算当前速度
                current_speed = math.sqrt(smooth_vx ** 2 + smooth_vy ** 2)
                target_speed = 0.03  # 目标减速到0.03

                # 如果当前速度大于目标速度，进行减速
                if current_speed > target_speed:
                    # 保持方向，但将速度减到0.03
                    if current_speed > 0:
                        smooth_vx = smooth_vx / current_speed * target_speed
                        smooth_vy = smooth_vy / current_speed * target_speed

                        turn_angle_deg = math.degrees(turn_angle)
                        print(
                            f"动态避障转向减速: 转向角度={turn_angle_deg:.1f}°, 当前速度={current_speed:.4f}, 减速到={target_speed:.4f}")

        # 更新历史速度
        self.prev_vx = smooth_vx
        self.prev_vy = smooth_vy

        return smooth_vx, smooth_vy

    def should_return_to_route(self, own_ship, obstacles):
        """判断是否应该返回原航线 - 简化逻辑，主要处理重新接近障碍物的情况"""
        # 如果正在返回原航线，检查是否重新接近障碍物
        if own_ship.returning_to_route:
            # 检查是否重新接近障碍物
            for obstacle in obstacles:
                distance = own_ship.distance_to_obstacle(obstacle)
                if distance < self.d0:  # 重新进入检测范围
                    print(f"重新接近障碍物，暂停返回原航线，距离: {distance:.3f}")
                    own_ship.returning_to_route = False
                    own_ship.path_following = False
                    # 重置返回时间跟踪
                    own_ship.return_start_time = None
                    own_ship.return_duration = 0.0
                    print(f"重新接近障碍物，暂停双重吸引力机制")
                    return False

        return False  # 返回逻辑已在避让结束时处理


class MaritimeEnvironment:
    """海事环境类 - 基于真实海图"""

    def __init__(self):
        # 加载真实海图数据
        self.load_geojson_data()
        # 创建基于原图的海岸线和地理特征
        self.create_coastline()
        self.create_navigation_channel()

    def load_geojson_data(self):
        """加载GeoJSON海图数据"""
        self.land_areas = None
        self.coastlines_data = None
        self.depth_contours = None

        try:
            # 加载陆地区域数据
            if os.path.exists(LNDARE_FILE):
                self.land_areas = gpd.read_file(LNDARE_FILE)
                print(f"已加载陆地区域数据: {len(self.land_areas)} 个区域")
                # 确保使用WGS84坐标系 (EPSG:4326)
                if self.land_areas.crs is None:
                    self.land_areas.crs = 'EPSG:4326'
                print(f"陆地区域坐标系: {self.land_areas.crs}")

            # 加载海岸线数据
            if os.path.exists(COALNE_FILE):
                self.coastlines_data = gpd.read_file(COALNE_FILE)
                print(f"已加载海岸线数据: {len(self.coastlines_data)} 条海岸线")
                # 确保使用WGS84坐标系
                if self.coastlines_data.crs is None:
                    self.coastlines_data.crs = 'EPSG:4326'
                print(f"海岸线坐标系: {self.coastlines_data.crs}")

            # 加载等深线数据
            if os.path.exists(DEPCNT_FILE):
                self.depth_contours = gpd.read_file(DEPCNT_FILE)
                print(f"已加载等深线数据: {len(self.depth_contours)} 条等深线")
                # 确保使用WGS84坐标系
                if self.depth_contours.crs is None:
                    self.depth_contours.crs = 'EPSG:4326'
                print(f"等深线坐标系: {self.depth_contours.crs}")

        except Exception as e:
            print(f"加载GeoJSON数据时出错: {e}")
            print("将使用模拟数据")

    def create_coastline(self):
        """创建海岸线"""
        # 基于大连到烟台区域的海岸线轮廓
        self.coastline_x = []
        self.coastline_y = []

        # 左侧海岸线 (辽东半岛)
        left_coast_y = np.linspace(37.0, 39.5, 50)
        left_coast_x = 121.0 + 0.1 * np.sin(0.8 * (left_coast_y - 37.0))

        # 右侧海岸线 (山东半岛)
        right_coast_y = np.linspace(37.0, 39.5, 50)
        right_coast_x = 122.0 - 0.1 * np.sin(0.6 * (right_coast_y - 37.0))

        # 上方海岸线
        top_coast_x = np.linspace(121.0, 122.0, 30)
        top_coast_y = 39.5 + 0.05 * np.sin(1.2 * (top_coast_x - 121.0))

        # 下方海岸线
        bottom_coast_x = np.linspace(121.0, 122.0, 30)
        bottom_coast_y = 37.0 - 0.05 * np.sin(1.0 * (bottom_coast_x - 121.0))

        self.coastlines = [
            (left_coast_x, left_coast_y),
            (right_coast_x, right_coast_y),
            (top_coast_x, top_coast_y),
            (bottom_coast_x, bottom_coast_y)
        ]

    def create_navigation_channel(self):
        """创建主航道"""
        # 主航道中心线 (大连到烟台航线)
        self.main_channel_x = np.linspace(121.6, 121.4, 100)
        self.main_channel_y = np.linspace(38.9, 37.5, 100) + 0.1 * np.sin(0.3 * (self.main_channel_x - 121.4))

        # 航道宽度
        self.channel_width = 0.1  # 航道宽度（度）


class LocalAvoidanceSimulation:
    """本船局部避碰仿真"""

    def __init__(self, create_display=False):
        self.own_ship = None
        self.obstacles = []  # 静态障碍物列表
        self.dynamic_obstacles = []  # 动态障碍物列表
        self.restricted_areas = []  # 禁航区列表
        self.path_planner = LocalPathPlanner()
        self.environment = MaritimeEnvironment()

        self.dt = 0.1  # 时间步长（分钟）
        self.simulation_time = 0.0  # 当前仿真时间（分钟）

        # 速度数据记录
        self.speed_history = []
        self.time_history = []

        # 航向数据记录
        self.heading_history = []
        
        # 是否创建matplotlib窗口（默认不创建）
        self.create_display = create_display
        self.fig1 = None
        self.fig2 = None
        self.fig3 = None
        self.fig4 = None
        self.ax_main = None
        self.ax_speed = None
        self.ax_heading = None
        self.ax_obs1 = None
        self.ax_cpa1 = None
        self.ax_restricted = None
        self.ax_cpa_restricted = None
        self.ax_dynamic = None
        self.ax_new = None
        self.ax_cpa2 = None
        self.ax_cpa3 = None
        self.all_figs = []
        
        if create_display:
            # 创建四个独立窗口
            # 窗口1：主图、速度变化图、航向变化图
            self.fig1 = plt.figure(figsize=(18, 12), num='Window 1 - Main, Speed & Heading')
            self.ax_main = plt.subplot2grid((2, 2), (0, 0), colspan=2)
            self.ax_speed = plt.subplot2grid((2, 2), (1, 0), colspan=1)
            self.ax_heading = plt.subplot2grid((2, 2), (1, 1), colspan=1)

            # 窗口2：子图1与CPA图1
            self.fig2 = plt.figure(figsize=(12, 10), num='Window 2 - Obs1 & CPA1')
            self.ax_obs1 = plt.subplot2grid((2, 1), (0, 0))
            self.ax_cpa1 = plt.subplot2grid((2, 1), (1, 0))

            # 窗口3：禁航区子图与禁航区CPA图
            self.fig3 = plt.figure(figsize=(12, 10), num='Window 3 - Restricted & CPA')
            self.ax_restricted = plt.subplot2grid((2, 1), (0, 0))
            self.ax_cpa_restricted = plt.subplot2grid((2, 1), (1, 0))

            # 窗口4：动态障碍子图、新增子图与剩余CPA图
            self.fig4 = plt.figure(figsize=(16, 12), num='Window 4 - Dynamic, New & CPAs')
            self.ax_dynamic = plt.subplot2grid((2, 3), (0, 0))
            self.ax_new = plt.subplot2grid((2, 3), (0, 1))
            self.ax_cpa2 = plt.subplot2grid((2, 3), (1, 0))
            self.ax_cpa3 = plt.subplot2grid((2, 3), (1, 1))

            self.setup_plots()

            # 保存所有figure的引用
            self.all_figs = [self.fig1, self.fig2, self.fig3, self.fig4]

        # 航向图交互标注相关
        self.heading_hover_annotation = None  # 悬停标注
        self.heading_fixed_annotations = []  # 固定标注列表
        self.heading_line = None  # 航向曲线对象

        # CPA数据记录（字典，键为障碍物ID，值为(时间列表, CPA值列表)）
        self.cpa_history = {}

        # 禁航区距离数据记录（字典，键为禁航区ID，值为(时间列表, 距离值列表)）
        self.restricted_area_distance_history = {}

    def setup_plots(self):
        """设置绘图环境"""
        # 主视图
        self.ax_main.set_xlim(118.0, 125.0)
        self.ax_main.set_ylim(36.0, 40.0)
        self.ax_main.set_xlabel('Longitude (°E)')
        self.ax_main.set_ylabel('Latitude (°N)')
        self.ax_main.set_title('Maritime Chart - Local Path Planning')
        self.ax_main.grid(True, alpha=0.3)
        self.ax_main.set_aspect('equal')

        self.ax_obs1.set_xlim(121.35, 121.65)
        self.ax_obs1.set_ylim(38.30, 38.65)
        self.ax_obs1.set_xlabel('Longitude (°E)')
        self.ax_obs1.set_ylabel('Latitude (°N)')
        self.ax_obs1.set_title('1')
        self.ax_obs1.grid(True, alpha=0.3)
        self.ax_obs1.set_aspect('equal')

        self.ax_restricted.set_xlim(121.3, 121.70)
        self.ax_restricted.set_ylim(38.00, 38.35)
        self.ax_restricted.set_xlabel('Longitude (°E)')
        self.ax_restricted.set_ylabel('Latitude (°N)')
        self.ax_restricted.set_title('2')
        self.ax_restricted.grid(True, alpha=0.1)
        self.ax_restricted.set_aspect('equal')

        self.ax_dynamic.set_xlim(121.25, 121.65)
        self.ax_dynamic.set_ylim(37.75, 38.05)
        self.ax_dynamic.set_xlabel('Longitude (°E)')
        self.ax_dynamic.set_ylabel('Latitude (°N)')
        self.ax_dynamic.set_title('3')
        self.ax_dynamic.grid(True, alpha=0.3)
        self.ax_dynamic.set_aspect('equal')

        self.ax_new.set_xlim(121.20, 121.65)
        self.ax_new.set_ylim(37.50, 37.85)
        self.ax_new.set_xlabel('Longitude (°E)')
        self.ax_new.set_ylabel('Latitude (°N)')
        self.ax_new.set_title('4')
        self.ax_new.grid(True, alpha=0.3)
        self.ax_new.set_aspect('equal')

        # 禁航区CPA图设置（放在第一个）
        self.ax_cpa_restricted.set_xlabel('Time (min)')
        self.ax_cpa_restricted.set_ylabel('CPA Distance (nm)')
        self.ax_cpa_restricted.set_title('Distance to Restricted Area')
        self.ax_cpa_restricted.grid(True, alpha=0.3)

        # CPA图1-3设置
        cpa_axes = [self.ax_cpa1, self.ax_cpa2, self.ax_cpa3]
        for i, ax_cpa in enumerate(cpa_axes):
            ax_cpa.set_xlabel('Time (min)')
            ax_cpa.set_ylabel('CPA Distance (nm)')
            ax_cpa.set_title(f'CPA with Obstacle {i + 1}')
            ax_cpa.grid(True, alpha=0.3)

        # 速度变化图
        self.ax_speed.set_xlabel('Time (min)')
        self.ax_speed.set_ylabel('Speed (nm/h)')
        self.ax_speed.set_title('Graph of speed variation')
        self.ax_speed.grid(True, alpha=0.3)

        # 航向变化图
        self.ax_heading.set_xlabel('Time (min)')
        self.ax_heading.set_ylabel('Heading (°)')
        self.ax_heading.set_title('Graph of heading variation')
        self.ax_heading.grid(True, alpha=0.3)

    def draw_environment(self, ax):
        """绘制环境背景"""
        # 绘制真实海图数据
        if hasattr(self.environment, 'land_areas') and self.environment.land_areas is not None:
            # 绘制陆地区域
            try:
                # 过滤大连到烟台区域的数据
                bounds = ax.get_xlim() + ax.get_ylim()
                xmin, xmax, ymin, ymax = bounds

                # 创建边界框进行空间过滤
                bbox = box(xmin, ymin, xmax, ymax)

                # 过滤陆地区域
                land_filtered = self.environment.land_areas[self.environment.land_areas.geometry.intersects(bbox)]
                if not land_filtered.empty:
                    land_filtered.plot(ax=ax, color='lightgray', alpha=0.6, edgecolor='brown', linewidth=1)
                    print(f"显示陆地区域: {len(land_filtered)} 个区域")
            except Exception as e:
                print(f"绘制陆地区域时出错: {e}")

        if hasattr(self.environment, 'coastlines_data') and self.environment.coastlines_data is not None:
            # 绘制海岸线
            try:
                bounds = ax.get_xlim() + ax.get_ylim()
                xmin, xmax, ymin, ymax = bounds
                bbox = box(xmin, ymin, xmax, ymax)

                # 过滤海岸线数据
                coast_filtered = self.environment.coastlines_data[
                    self.environment.coastlines_data.geometry.intersects(bbox)]
                if not coast_filtered.empty:
                    coast_filtered.plot(ax=ax, color='brown', linewidth=2, alpha=0.8)
                    print(f"显示海岸线: {len(coast_filtered)} 条")
            except Exception as e:
                print(f"绘制海岸线时出错: {e}")

        if hasattr(self.environment, 'depth_contours') and self.environment.depth_contours is not None:
            # 绘制等深线
            try:
                bounds = ax.get_xlim() + ax.get_ylim()
                xmin, xmax, ymin, ymax = bounds
                bbox = box(xmin, ymin, xmax, ymax)

                # 过滤等深线数据
                depth_filtered = self.environment.depth_contours[
                    self.environment.depth_contours.geometry.intersects(bbox)]
                if not depth_filtered.empty:
                    depth_filtered.plot(ax=ax, color='blue', linewidth=1, alpha=0.5)
                    print(f"显示等深线: {len(depth_filtered)} 条")
            except Exception as e:
                print(f"绘制等深线时出错: {e}")

        # 如果没有真实数据，使用模拟海岸线
        if not (hasattr(self.environment, 'coastlines_data') and self.environment.coastlines_data is not None):
            for coast_x, coast_y in self.environment.coastlines:
                ax.plot(coast_x, coast_y, 'brown', linewidth=2, alpha=0.8)
                # 填充陆地区域
                if len(coast_x) > 2:
                    ax.fill_between(coast_x, coast_y,
                                    [ax.get_ylim()[0]] * len(coast_x) if coast_y[0] < 20 else [ax.get_ylim()[1]] * len(
                                        coast_x),
                                    color='lightgray', alpha=0.3)

    def add_obstacle_ship(self, x, y, ship_id, size=1.0):
        """添加静态障碍船舶"""
        obstacle = StaticObstacleShip(x, y, ship_id, size)
        self.obstacles.append(obstacle)
        return obstacle

    def add_dynamic_obstacle_ship(self, x, y, ship_id, size=1.0, speed=0.05, heading=0.0):
        """添加动态障碍船舶"""
        dynamic_obstacle = DynamicObstacleShip(x, y, ship_id, size, speed, heading)
        self.dynamic_obstacles.append(dynamic_obstacle)
        return dynamic_obstacle
    
    def load_dynamic_obstacles_from_config(self, config_data):
        """从配置数据加载动态障碍船
        
        Args:
            config_data: 配置数据字典，包含obstacles.dynamic_ships数组
            
        Returns:
            加载的动态障碍船数量
        """
        if not config_data or 'obstacles' not in config_data:
            return 0
        
        obstacles_config = config_data.get('obstacles', {})
        dynamic_ships = obstacles_config.get('dynamic_ships', [])
        
        count = 0
        for ship in dynamic_ships:
            try:
                # 从配置中获取船舶信息
                ship_id = ship.get('id', 100 + count)
                lon = ship.get('lon')
                lat = ship.get('lat')
                speed_knots = ship.get('speed', 30.0)  # 航速（节）
                heading_deg = ship.get('heading', 0.0)  # 航向（度）
                
                if lon is None or lat is None:
                    print(f"⚠️ 动态障碍船 ID {ship_id} 缺少位置信息，跳过")
                    continue
                
                # 转换航向为弧度
                heading_rad = math.radians(heading_deg)
                
                # 添加动态障碍船
                self.add_dynamic_obstacle_ship(lon, lat, ship_id, 1.0, speed_knots, heading_rad)
                
                print(f"✓ 从配置加载动态障碍船:")
                print(f"  船舶ID: {ship_id}")
                print(f"  位置: ({lon:.4f}, {lat:.4f})")
                print(f"  航速: {speed_knots:.1f} 节")
                print(f"  航向: {heading_deg:.1f}°")
                
                count += 1
            except Exception as e:
                print(f"✗ 加载动态障碍船失败: {e}")
                continue
        
        return count

    def get_user_input_static_obstacle(self, suggested_id=None):
        """获取用户输入的静态障碍船信息
        """
        print("请输入静态障碍船的信息（输入 'q' 退出添加）：")

        try:
            # 获取位置信息
            x_input = input("请输入经度 (x坐标, 或输入'q'退出): ")
            if x_input.lower() == 'q':
                return None
            x = float(x_input)

            y_input = input("请输入纬度 (y坐标, 或输入'q'退出): ")
            if y_input.lower() == 'q':
                return None
            y = float(y_input)

            # 获取船舶ID（提供建议ID）
            if suggested_id is not None:
                ship_id_input = input(f"请输入船舶ID (整数, 建议{suggested_id}, 或输入'q'退出): ") or str(suggested_id)
                if ship_id_input.lower() == 'q':
                    return None
                ship_id = int(ship_id_input)
            else:
                ship_id_input = input("请输入船舶ID (整数, 或输入'q'退出): ")
                if ship_id_input.lower() == 'q':
                    return None
                ship_id = int(ship_id_input)

            # 获取尺寸信息（可选）
            size_input = input("请输入船舶尺寸 (默认1.0, 或输入'q'退出): ") or "1.0"
            if size_input.lower() == 'q':
                return None
            size = float(size_input)

            # 创建静态障碍船
            static_obstacle = self.add_obstacle_ship(x, y, ship_id, size)

            print(f"\n✓ 静态障碍船设置完成:")
            print(f"  位置: ({x:.4f}, {y:.4f})")
            print(f"  船舶ID: {ship_id}")
            print(f"  尺寸: {size:.2f}")
            print(f"  半径: {static_obstacle.radius_meters:.1f} 米")

            return static_obstacle

        except ValueError as e:
            print(f"输入错误: {e}")
            print("使用默认参数创建静态障碍船")
            default_id = suggested_id if suggested_id is not None else 1
            return self.add_obstacle_ship(121.5, 38.2, default_id, 1.0)
        except KeyboardInterrupt:
            print("\n用户取消输入，退出添加静态障碍船")
            return None

    def get_user_input_dynamic_obstacle(self, suggested_id=None):
        """获取用户输入的动态障碍船信息
        """
        print("请输入动态障碍船的信息（输入 'q' 退出添加）：")

        try:
            # 获取位置信息
            x_input = input("请输入经度 (x坐标, 或输入'q'退出): ")
            if x_input.lower() == 'q':
                return None
            x = float(x_input)

            y_input = input("请输入纬度 (y坐标, 或输入'q'退出): ")
            if y_input.lower() == 'q':
                return None
            y = float(y_input)

            # 获取船舶ID（提供建议ID）
            if suggested_id is not None:
                ship_id_input = input(f"请输入船舶ID (整数, 建议{suggested_id}, 或输入'q'退出): ") or str(suggested_id)
                if ship_id_input.lower() == 'q':
                    return None
                ship_id = int(ship_id_input)
            else:
                ship_id_input = input("请输入船舶ID (整数, 或输入'q'退出): ")
                if ship_id_input.lower() == 'q':
                    return None
                ship_id = int(ship_id_input)

            # 获取速度信息
            speed_input = input("请输入船舶速度 (海里/小时, 默认30, 或输入'q'退出): ") or "30"
            if speed_input.lower() == 'q':
                return None
            speed = float(speed_input)

            # 获取航向信息（航海坐标系：0°=正北，90°=正东，180°=正南，270°=正西）
            heading_input = input("请输入船舶航向 (度, 0-360, 航海坐标系: 0°=正北, 90°=正东, 或输入'q'退出): ")
            if heading_input.lower() == 'q':
                return None
            heading_deg = float(heading_input)
            heading = math.radians(heading_deg)  # 转换为弧度

            # 创建动态障碍船（使用默认尺寸1.0）
            dynamic_obstacle = self.add_dynamic_obstacle_ship(x, y, ship_id, 1.0, speed, heading)

            print(f"\n✓ 动态障碍船设置完成:")
            print(f"  位置: ({x:.4f}, {y:.4f})")
            print(f"  船舶ID: {ship_id}")
            print(f"  速度: {speed:.1f} 海里/小时")
            print(f"  航向: {heading_deg:.1f}° ({heading:.3f} 弧度)")

            return dynamic_obstacle

        except ValueError as e:
            print(f"输入错误: {e}")
            print("使用默认参数创建动态障碍船")
            default_id = suggested_id if suggested_id is not None else 999
            return self.add_dynamic_obstacle_ship(121.3, 37.95, default_id, 1.0, 30.0, math.radians(0))
        except KeyboardInterrupt:
            print("\n用户取消输入，退出添加动态障碍船")
            return None

    def on_heading_hover(self, event):
        """航向图鼠标悬停事件处理"""
        if event.inaxes != self.ax_heading or self.heading_line is None:
            # 如果鼠标不在航向图上，移除悬停标注
            if self.heading_hover_annotation is not None:
                self.heading_hover_annotation.remove()
                self.heading_hover_annotation = None
                self.fig1.canvas.draw_idle()
            return

        # 如果没有数据，返回
        if len(self.time_history) < 2 or len(self.heading_history) < 2:
            return

        # 找到最接近鼠标位置的点
        x_mouse = event.xdata
        y_mouse = event.ydata

        if x_mouse is None or y_mouse is None:
            return

        # 计算距离最近的点
        distances = [(abs(t - x_mouse), i) for i, t in enumerate(self.time_history)]
        min_dist, idx = min(distances)

        # 如果鼠标距离太远，不显示标注
        if min_dist > (max(self.time_history) - min(self.time_history)) * 0.05:
            if self.heading_hover_annotation is not None:
                self.heading_hover_annotation.remove()
                self.heading_hover_annotation = None
                self.fig1.canvas.draw_idle()
            return

        # 获取该点的时间和航向
        time_val = self.time_history[idx]
        heading_val = self.heading_history[idx]

        # 移除旧的悬停标注
        if self.heading_hover_annotation is not None:
            self.heading_hover_annotation.remove()

        # 创建新的悬停标注
        self.heading_hover_annotation = self.ax_heading.annotate(
            f'Time: {time_val:.2f} min\nHeading: {heading_val:.1f}°',
            xy=(time_val, heading_val),
            xytext=(20, 20), textcoords='offset points',
            bbox=dict(boxstyle='round,pad=0.5', facecolor='yellow', alpha=0.8, edgecolor='black'),
            arrowprops=dict(arrowstyle='->', connectionstyle='arc3,rad=0', color='black', lw=1.5),
            fontsize=9, color='black'
        )

        self.fig1.canvas.draw_idle()

    def on_heading_click(self, event):
        """航向图鼠标点击事件处理"""
        if event.inaxes != self.ax_heading or event.button != 1:  # 只处理左键点击
            return

        # 如果没有数据，返回
        if len(self.time_history) < 2 or len(self.heading_history) < 2:
            return

        # 找到最接近鼠标位置的点
        x_mouse = event.xdata
        y_mouse = event.ydata

        if x_mouse is None or y_mouse is None:
            return

        # 计算距离最近的点
        distances = [(abs(t - x_mouse), i) for i, t in enumerate(self.time_history)]
        min_dist, idx = min(distances)

        # 如果鼠标距离太远，不添加标注
        if min_dist > (max(self.time_history) - min(self.time_history)) * 0.05:
            return

        # 获取该点的时间、航向和经纬度
        time_val = self.time_history[idx]
        heading_val = self.heading_history[idx]

        # 从本船路径中获取对应的经纬度
        if self.own_ship and idx < len(self.own_ship.path_x) and idx < len(self.own_ship.path_y):
            lon_val = self.own_ship.path_x[idx]
            lat_val = self.own_ship.path_y[idx]
        else:
            lon_val = 0.0
            lat_val = 0.0

        # 创建固定标注（包含经纬度信息）
        annotation_text = f'Time: {time_val:.2f} min\nHeading: {heading_val:.1f}°\nLon: {lon_val:.4f}°E\nLat: {lat_val:.4f}°N'
        fixed_annotation = self.ax_heading.annotate(
            annotation_text,
            xy=(time_val, heading_val),
            xytext=(20, -40), textcoords='offset points',
            bbox=dict(boxstyle='round,pad=0.5', facecolor='lightblue', alpha=0.9, edgecolor='blue'),
            arrowprops=dict(arrowstyle='->', connectionstyle='arc3,rad=0', color='blue', lw=2),
            fontsize=9, color='darkblue', weight='bold'
        )

        # 添加到固定标注列表
        self.heading_fixed_annotations.append(fixed_annotation)

        self.fig1.canvas.draw_idle()

    def on_heading_right_click(self, event):
        """航向图鼠标右键点击事件处理 - 删除最近的固定标注"""
        if event.inaxes != self.ax_heading or event.button != 3:  # 只处理右键点击
            return

        # 如果没有固定标注，返回
        if not self.heading_fixed_annotations:
            return

        x_mouse = event.xdata
        y_mouse = event.ydata

        if x_mouse is None or y_mouse is None:
            return

        # 找到距离鼠标最近的固定标注
        min_distance = float('inf')
        closest_annotation = None

        for ann in self.heading_fixed_annotations:
            # 获取标注的位置
            ann_x, ann_y = ann.xy
            # 计算距离（需要考虑坐标轴比例）
            # 归一化距离
            x_range = self.ax_heading.get_xlim()[1] - self.ax_heading.get_xlim()[0]
            y_range = self.ax_heading.get_ylim()[1] - self.ax_heading.get_ylim()[0]

            normalized_dist = math.sqrt(
                ((ann_x - x_mouse) / x_range) ** 2 +
                ((ann_y - y_mouse) / y_range) ** 2
            )

            if normalized_dist < min_distance:
                min_distance = normalized_dist
                closest_annotation = ann

        # 如果找到了最近的标注且距离不太远，删除它
        if closest_annotation is not None and min_distance < 0.1:  # 阈值
            closest_annotation.remove()
            self.heading_fixed_annotations.remove(closest_annotation)
            self.fig1.canvas.draw_idle()
            print(f"已删除固定标注")
        else:
            print(f"未找到附近的固定标注")

    def add_restricted_area(self, center_x, center_y, width, height, area_id, repulsion_strength=1.0):
        """添加矩形禁航区"""
        restricted_area = RestrictedArea(center_x, center_y, width, height, area_id, repulsion_strength)
        self.restricted_areas.append(restricted_area)
        return restricted_area

    def add_polygon_restricted_area(self, vertices, area_id, repulsion_strength=1.0):
        """添加多边形禁航区"""
        polygon_area = PolygonRestrictedArea(vertices, area_id, repulsion_strength)
        self.restricted_areas.append(polygon_area)
        return polygon_area

    def get_user_input_polygon_restricted_area(self, suggested_id=None):
        """
        获取用户输入的多边形禁航区顶点信息
        用户输入顶点经纬度，系统按顺序连接形成多边形
        """
        print("\n=== 多边形禁航区设置 ===")
        print("请输入多边形顶点的经纬度（至少需要3个顶点）")
        print("输入 'done' 完成顶点输入，输入 'q' 退出")

        vertices = []
        vertex_count = 0

        try:
            while True:
                vertex_count += 1
                print(f"\n--- 顶点 {vertex_count} ---")

                # 获取经度
                lon_input = input(f"顶点{vertex_count} 经度 (或输入'done'完成/'q'退出): ").strip()
                if lon_input.lower() == 'q':
                    return None
                if lon_input.lower() == 'done':
                    if len(vertices) < 3:
                        print(f"⚠ 至少需要3个顶点，当前只有{len(vertices)}个，请继续输入")
                        vertex_count -= 1
                        continue
                    else:
                        break

                lon = float(lon_input)

                # 获取纬度
                lat_input = input(f"顶点{vertex_count} 纬度 (或输入'q'退出): ").strip()
                if lat_input.lower() == 'q':
                    return None

                lat = float(lat_input)

                # 添加顶点
                vertices.append((lon, lat))
                print(f"✓ 顶点{vertex_count} 添加成功: ({lon:.4f}, {lat:.4f})")

                # 显示当前所有顶点
                print(f"\n当前已输入 {len(vertices)} 个顶点:")
                for i, (vx, vy) in enumerate(vertices, 1):
                    print(f"  顶点{i}: ({vx:.4f}, {vy:.4f})")

            # 确定禁航区ID
            if suggested_id is not None:
                area_id = suggested_id
            else:
                area_id_input = input("\n请输入禁航区ID (整数, 默认1): ").strip() or "1"
                area_id = int(area_id_input)

            # 创建多边形禁航区
            polygon_area = self.add_polygon_restricted_area(vertices, area_id, 1.0)

            print(f"\n✓ 多边形禁航区设置完成:")
            print(f"  禁航区ID: {area_id}")
            print(f"  顶点数量: {len(vertices)}")
            print(f"  中心点: ({polygon_area.center_x:.4f}, {polygon_area.center_y:.4f})")
            print(
                f"  边界范围: X[{polygon_area.x_min:.4f}, {polygon_area.x_max:.4f}], Y[{polygon_area.y_min:.4f}, {polygon_area.y_max:.4f}]")
            print(f"  顶点列表:")
            for i, (vx, vy) in enumerate(vertices, 1):
                print(f"    顶点{i}: ({vx:.4f}, {vy:.4f})")

            return polygon_area

        except ValueError as e:
            print(f"✗ 输入错误: {e}")
            print("禁航区创建失败")
            return None
        except KeyboardInterrupt:
            print("\n用户取消输入")
            return None

    def find_json_file(self, json_filename):
        """从当前工作目录查找JSON文件"""
        # 在当前工作目录查找
        current_dir_path = os.path.join(os.getcwd(), json_filename)
        if os.path.exists(current_dir_path):
            print(f"✓ 在当前目录找到文件: {current_dir_path}")
            return current_dir_path
        
        # 找不到，返回None
        print(f"✗ 文件不存在: {current_dir_path}")
        return None

    def create_own_ship(self, start_x, start_y, target_x, target_y, global_path=None):
        """
        创建本船
        """
        self.own_ship = OwnShip(start_x, start_y, target_x, target_y, global_path=global_path)
        return self.own_ship

    def calculate_cpa(self, own_ship, obstacle):
        """
        计算本船与障碍物的最小会遇距离（CPA）
        """
        # 计算相对位置向量（从本船指向障碍物）
        dx = obstacle.x - own_ship.x
        dy = obstacle.y - own_ship.y
        distance = math.sqrt(dx ** 2 + dy ** 2)

        # 对于静态障碍物，CPA就是当前距离
        if isinstance(obstacle, StaticObstacleShip):
            cpa = distance - obstacle.radius - own_ship.radius
            return (cpa, 0.0)  # 静态障碍物，TCPA为0

        # 对于动态障碍物，需要计算相对运动
        if isinstance(obstacle, DynamicObstacleShip):
            # 本船速度向量
            v_own_x = own_ship.vx
            v_own_y = own_ship.vy

            # 障碍物速度向量
            v_obs_x = obstacle.vx
            v_obs_y = obstacle.vy

            # 相对速度向量（本船相对于障碍物）
            v_rel_x = v_own_x - v_obs_x
            v_rel_y = v_own_y - v_obs_y
            v_rel_magnitude = math.sqrt(v_rel_x ** 2 + v_rel_y ** 2)

            # 如果相对速度很小，说明基本静止相对，CPA就是当前距离
            if v_rel_magnitude < 0.0001:
                cpa = distance - obstacle.radius - own_ship.radius
                return (cpa, 0.0)

            # 归一化相对速度向量
            v_rel_dir_x = v_rel_x / v_rel_magnitude
            v_rel_dir_y = v_rel_y / v_rel_magnitude

            # 计算相对位置向量在相对速度方向上的投影
            # 负投影表示正在接近，正投影表示正在远离
            projection = dx * v_rel_dir_x + dy * v_rel_dir_y

            # 如果投影为正，说明已经错过最近点，正在远离
            if projection > 0:
                # 已错过最近点，当前距离就是CPA
                cpa = distance - obstacle.radius - own_ship.radius
                tcpa = 0.0
            else:
                # 计算到最近会遇点的时间（分钟）
                tcpa = -projection / v_rel_magnitude

                # 如果TCPA很大（超过1小时），认为不太可能相遇
                if tcpa > 60.0:
                    cpa = distance - obstacle.radius - own_ship.radius
                    tcpa = 0.0
                else:
                    # 计算最近会遇点的位置
                    # CPA点的位置 = 障碍物当前位置 + 相对速度 * TCPA
                    cpa_x = obstacle.x + v_rel_x * tcpa
                    cpa_y = obstacle.y + v_rel_y * tcpa

                    # 计算本船在CPA点的位置
                    own_cpa_x = own_ship.x + v_own_x * tcpa
                    own_cpa_y = own_ship.y + v_own_y * tcpa

                    # 计算CPA时的距离
                    cpa_distance = math.sqrt((cpa_x - own_cpa_x) ** 2 + (cpa_y - own_cpa_y) ** 2)
                    cpa = cpa_distance - obstacle.radius - own_ship.radius

            return (cpa, tcpa)

        # 其他类型障碍物，返回当前距离
        cpa = distance - obstacle.radius - own_ship.radius
        return (cpa, 0.0)

    def update_simulation(self):
        """更新仿真"""
        if self.own_ship is None:
            return

        # 首先检查是否已到达终点
        target_distance = math.sqrt((self.own_ship.original_target_x - self.own_ship.x) ** 2 +
                                    (self.own_ship.original_target_y - self.own_ship.y) ** 2)
        if target_distance < self.path_planner.d_goal:
            print(f"船舶已到达终点，仿真停止！距离目标: {target_distance:.4f}")
            # 停止船舶运动
            self.own_ship.vx = 0.0
            self.own_ship.vy = 0.0
            return

        try:
            # 更新所有动态障碍船位置
            for dynamic_obstacle in self.dynamic_obstacles:
                dynamic_obstacle.update_position(self.dt)

            # 合并所有障碍物（静态+动态）用于避碰计算
            all_obstacles = self.obstacles + self.dynamic_obstacles

            # 检查是否应该返回原航线
            self.path_planner.should_return_to_route(self.own_ship, all_obstacles)

            # 如果正在避让，暂时停止跟随路径
            if self.own_ship.avoiding:
                self.own_ship.path_following = False
            else:
                self.own_ship.path_following = True

            # 计算新速度（使用所有障碍物）
            vx, vy = self.path_planner.calculate_velocity(self.own_ship, all_obstacles, self.restricted_areas)

            # 检查速度是否有效
            if not (math.isfinite(vx) and math.isfinite(vy)):
                print(f"警告: 无效速度 vx={vx}, vy={vy}")
                vx, vy = 0.0, 0.0

            self.own_ship.vx = vx
            self.own_ship.vy = vy

            # 更新位置
            self.own_ship.update_position(self.dt)

            # 记录速度数据用于绘制速度变化图
            current_speed = math.sqrt(vx ** 2 + vy ** 2)
            self.speed_history.append(current_speed)
            self.time_history.append(self.simulation_time)

            # 记录航向数据用于绘制航向变化图（转换为度数，航海坐标系：0°=正北）
            current_heading_deg = math.degrees(self.own_ship.heading)
            # 确保航向在0-360度范围内
            if current_heading_deg < 0:
                current_heading_deg += 360
            self.heading_history.append(current_heading_deg)

            # 计算并记录所有障碍物的CPA
            all_obstacles = self.obstacles + self.dynamic_obstacles
            for obstacle in all_obstacles:
                obstacle_id = obstacle.ship_id
                cpa, tcpa = self.calculate_cpa(self.own_ship, obstacle)

                # 初始化历史记录
                if obstacle_id not in self.cpa_history:
                    self.cpa_history[obstacle_id] = ([], [])

                # 记录CPA数据
                self.cpa_history[obstacle_id][0].append(self.simulation_time)
                self.cpa_history[obstacle_id][1].append(cpa if cpa is not None else float('inf'))

            # 计算并记录本船到所有禁航区的距离
            for area in self.restricted_areas:
                area_id = area.area_id
                # 计算到禁航区边界的最短距离
                distance_to_boundary = self.path_planner.distance_to_rectangle(
                    self.own_ship.x, self.own_ship.y,
                    area.x_min, area.x_max,
                    area.y_min, area.y_max
                )

                # 初始化历史记录
                if area_id not in self.restricted_area_distance_history:
                    self.restricted_area_distance_history[area_id] = ([], [])

                # 记录距离数据（减去本船半径，得到实际距离）
                actual_distance = max(0.0, distance_to_boundary - self.own_ship.radius)
                self.restricted_area_distance_history[area_id][0].append(self.simulation_time)
                self.restricted_area_distance_history[area_id][1].append(actual_distance)

            # 检查位置是否有效
            if not (math.isfinite(self.own_ship.x) and math.isfinite(self.own_ship.y)):
                print(f"警告: 无效位置 x={self.own_ship.x}, y={self.own_ship.y}")
                return

            self.simulation_time += self.dt

        except Exception as e:
            print(f"仿真更新错误: {e}")
            print(f"船舶位置: ({self.own_ship.x}, {self.own_ship.y})")
            print(f"船舶速度: ({self.own_ship.vx}, {self.own_ship.vy})")
            print(f"避让状态: {self.own_ship.avoiding}")
            raise

    def draw_ships(self, ax):
        """绘制船舶"""
        # 绘制禁航区 - 红色透明方格
        for area in self.restricted_areas:
            if isinstance(area, PolygonRestrictedArea):
                # 绘制多边形禁航区
                from matplotlib.patches import Polygon
                polygon = Polygon(area.vertices, facecolor='red', alpha=0.3,
                                  edgecolor='red', linewidth=2, closed=True)
                ax.add_patch(polygon)

                # 禁航区ID标签（在中心点）
                ax.text(area.center_x, area.center_y, f'R{area.area_id}',
                        ha='center', va='center', fontsize=10, color='darkred', weight='bold',
                        bbox=dict(boxstyle='round,pad=0.3', facecolor='white', alpha=0.8))

                # 禁航区安全距离圈
                safe_circle = Circle((area.center_x, area.center_y), area.radius + area.safe_distance,
                                     fill=False, color='orange', linestyle='-', alpha=0.8, linewidth=2)
                ax.add_patch(safe_circle)

                # 在每个顶点显示经纬度
                offset = 0.003
                for i, (vx, vy) in enumerate(area.vertices, 1):
                    # 绘制顶点
                    ax.plot(vx, vy, 'ro', markersize=5, alpha=0.8)
                    # 标注顶点编号和坐标
                    ax.text(vx + offset, vy + offset,
                            f'V{i}\n{vx:.4f}°E\n{vy:.4f}°N',
                            ha='left', va='bottom', fontsize=6, color='darkred',
                            bbox=dict(boxstyle='round,pad=0.2', facecolor='white', alpha=0.7))

            elif isinstance(area, RestrictedArea):
                # 绘制矩形禁航区（原有逻辑）
                # 禁航区矩形（红色透明）
                from matplotlib.patches import Rectangle
                rect = Rectangle((area.x_min, area.y_min), area.width, area.height,
                                 facecolor='red', alpha=0.3, edgecolor='red', linewidth=2)
                ax.add_patch(rect)

                # 禁航区ID标签
                ax.text(area.center_x, area.center_y, f'R{area.area_id}',
                        ha='center', va='center', fontsize=10, color='darkred', weight='bold',
                        bbox=dict(boxstyle='round,pad=0.3', facecolor='white', alpha=0.8))

                # 禁航区安全距离圈（主要显示圈）
                safe_circle = Circle((area.center_x, area.center_y), area.radius + area.safe_distance,
                                     fill=False, color='orange', linestyle='-', alpha=0.8, linewidth=2)
                ax.add_patch(safe_circle)

                # 在禁航区四个角显示经纬度（黑白字体，无框，靠近顶点）
                offset = 0.003  # 文本偏移量（更小，更靠近顶点）

                # 左下角
                ax.text(area.x_min - offset, area.y_min - offset,
                        f'{area.x_min:.4f}°E\n{area.y_min:.4f}°N',
                        ha='right', va='top', fontsize=6, color='black')

                # 右下角
                ax.text(area.x_max + offset, area.y_min - offset,
                        f'{area.x_max:.4f}°E\n{area.y_min:.4f}°N',
                        ha='left', va='top', fontsize=6, color='black')

                # 左上角
                ax.text(area.x_min - offset, area.y_max + offset,
                        f'{area.x_min:.4f}°E\n{area.y_max:.4f}°N',
                        ha='right', va='bottom', fontsize=6, color='black')

                # 右上角
                ax.text(area.x_max + offset, area.y_max + offset,
                        f'{area.x_max:.4f}°E\n{area.y_max:.4f}°N',
                        ha='left', va='bottom', fontsize=6, color='black')

        # 绘制静态障碍物 - 红点表示
        for obstacle in self.obstacles:
            # 障碍物红点
            ax.plot(obstacle.x, obstacle.y, 'ro', markersize=3, alpha=0.8,
                    label='Static Obstacle' if obstacle == self.obstacles[0] else "")

            # 安全圈（显示障碍物半径）
            circle = Circle((obstacle.x, obstacle.y), obstacle.radius,
                            fill=False, color='red', linestyle='-', alpha=0.8, linewidth=2)
            ax.add_patch(circle)

            # 检测圈（显示静态障碍物影响范围）
            display_radius = max(self.path_planner.static_safe_distance, 0.01)  # 静态障碍物斥力圈
            detection_circle = Circle((obstacle.x, obstacle.y), display_radius,
                                      fill=False, color='orange', linestyle='-.', alpha=0.6, linewidth=2)
            ax.add_patch(detection_circle)

            # 障碍物ID
            ax.text(obstacle.x, obstacle.y + 0.01, f'S{obstacle.ship_id}',
                    ha='center', va='bottom', fontsize=8, color='red', weight='bold')

        # 绘制动态障碍物 - 蓝色表示
        for dynamic_obstacle in self.dynamic_obstacles:
            # 动态障碍物蓝点
            ax.plot(dynamic_obstacle.x, dynamic_obstacle.y, 'bo', markersize=3, alpha=0.8,
                    label='Dynamic Obstacle' if dynamic_obstacle == self.dynamic_obstacles[0] else "")

            # 安全圈（显示障碍物半径）- 已禁用
            # circle = Circle((dynamic_obstacle.x, dynamic_obstacle.y), dynamic_obstacle.radius,
            #                 fill=False, color='blue', linestyle='-', alpha=0.8, linewidth=2)
            # ax.add_patch(circle)

            # 最小安全距离圈（红色虚线，禁止进入区域）
            min_safe_dist = getattr(dynamic_obstacle, 'min_safe_distance', self.path_planner.min_safe_distance)
            min_safe_circle = Circle((dynamic_obstacle.x, dynamic_obstacle.y), min_safe_dist,
                                     fill=False, color='red', linestyle='-.', alpha=0.8, linewidth=2)
            ax.add_patch(min_safe_circle)

            # 检测圈（显示动态障碍物影响范围）
            display_radius = max(self.path_planner.d0, 0.08)  # 动态障碍物斥力圈（0.08）
            detection_circle = Circle((dynamic_obstacle.x, dynamic_obstacle.y), display_radius,
                                      fill=False, color='cyan', linestyle='-.', alpha=0.6, linewidth=2)
            ax.add_patch(detection_circle)

            # 动态障碍物ID
            ax.text(dynamic_obstacle.x, dynamic_obstacle.y + 0.01, f'D{dynamic_obstacle.ship_id}',
                    ha='center', va='bottom', fontsize=8, color='blue', weight='bold')

            # 绘制动态障碍船的运动轨迹
            if len(dynamic_obstacle.path_x) > 1:
                ax.plot(dynamic_obstacle.path_x, dynamic_obstacle.path_y,
                        'b--', linewidth=1, alpha=0.6,
                        label='Dynamic Path' if dynamic_obstacle == self.dynamic_obstacles[0] else "")

            # 绘制动态障碍船的航向箭头（航海坐标系）
            if dynamic_obstacle.is_moving and dynamic_obstacle.speed > 0:
                arrow_length = 0.05
                arrow_x = dynamic_obstacle.x + arrow_length * math.sin(dynamic_obstacle.heading)
                arrow_y = dynamic_obstacle.y + arrow_length * math.cos(dynamic_obstacle.heading)
                ax.annotate('', xy=(arrow_x, arrow_y), xytext=(dynamic_obstacle.x, dynamic_obstacle.y),
                            arrowprops=dict(arrowstyle='->', color='blue', lw=2, alpha=0.8))

        # 绘制本船
        if self.own_ship:
            # 原始航线（紫色虚线）
            ax.plot(self.own_ship.original_path_x, self.own_ship.original_path_y,
                    'm--', alpha=0.7, linewidth=2, label='A* Path Planning')

            # 已走过的路径（绿色）
            if len(self.own_ship.path_x) > 1:
                ax.plot(self.own_ship.path_x, self.own_ship.path_y,
                        'g-', linewidth=3, alpha=0.8, label='Traveled Path')

                # 在航迹线上每隔一定数量的点添加方向箭头
                arrow_interval = 15
                arrow_length = 0.02  # 箭头长度
                for i in range(0, len(self.own_ship.path_x) - 1, arrow_interval):
                    # 计算当前点到下一个点的方向
                    dx = self.own_ship.path_x[i + 1] - self.own_ship.path_x[i]
                    dy = self.own_ship.path_y[i + 1] - self.own_ship.path_y[i]
                    distance = math.sqrt(dx ** 2 + dy ** 2)

                    if distance > 0.0001:  # 避免除零
                        # 归一化方向向量
                        dir_x = dx / distance
                        dir_y = dy / distance

                        # 计算箭头终点
                        arrow_end_x = self.own_ship.path_x[i] + arrow_length * dir_x
                        arrow_end_y = self.own_ship.path_y[i] + arrow_length * dir_y

                        # 绘制箭头
                        ax.annotate('', xy=(arrow_end_x, arrow_end_y),
                                    xytext=(self.own_ship.path_x[i], self.own_ship.path_y[i]),
                                    arrowprops=dict(arrowstyle='->', color='purple', lw=2.0, alpha=0.7))

            ship_color = 'blue'
            ax.plot(self.own_ship.x, self.own_ship.y, 'o', color=ship_color,
                    markersize=3, alpha=0.9, label='Own Ship')

            # 显示前方临时目标点（只在返回原航线状态时显示）
            if self.own_ship.returning_to_route:
                temp_x, temp_y = self.own_ship.get_next_temp_target()
                ax.plot(temp_x, temp_y, 'yo', markersize=8, alpha=0.8, label='Forward Temp Target')
                ax.plot([self.own_ship.x, temp_x], [self.own_ship.y, temp_y],
                        'y--', alpha=0.6, linewidth=2)

                # 显示前瞻距离
                ax.text(temp_x, temp_y + 0.01, f'Forward Target\n({temp_x:.3f}, {temp_y:.3f})',
                        ha='center', va='bottom', fontsize=6, color='orange',
                        bbox=dict(boxstyle='round,pad=0.2', facecolor='yellow', alpha=0.7))

            # 前瞻点显示（使用固定距离，航海坐标系）
            if self.own_ship.avoiding:
                preview_distance = 0.05  # 固定前瞻距离
                preview_x = self.own_ship.x + preview_distance * math.sin(self.own_ship.heading)
                preview_y = self.own_ship.y + preview_distance * math.cos(self.own_ship.heading)
                ax.plot(preview_x, preview_y, 'ro', markersize=6, alpha=0.7)
                ax.plot([self.own_ship.x, preview_x], [self.own_ship.y, preview_y],
                        'r--', alpha=0.5, linewidth=1)

            # 航向箭头（航海坐标系）
            arrow_length = 0.05  # 缩小箭头长度
            arrow_x = self.own_ship.x + arrow_length * math.sin(self.own_ship.heading)
            arrow_y = self.own_ship.y + arrow_length * math.cos(self.own_ship.heading)
            ax.annotate('', xy=(arrow_x, arrow_y), xytext=(self.own_ship.x, self.own_ship.y),
                        arrowprops=dict(arrowstyle='->', color=ship_color, lw=2))

            # 本船标识
            ax.text(self.own_ship.x, self.own_ship.y - 0.05, 'OWN SHIP',
                    ha='center', va='center', fontsize=8, weight='bold')

            # 起点 - 绿色三角形
            ax.plot(self.own_ship.start_x, self.own_ship.start_y, 'g^',
                    markersize=12, label='Start Point')

            # 目标点
            ax.plot(self.own_ship.target_x, self.own_ship.target_y, 'r*',
                    markersize=15, label='Target')

            # 状态信息
            status = "AVOIDING" if self.own_ship.avoiding else "NORMAL"
            if self.own_ship.returning_to_route:
                status = "RETURNING TO ROUTE"

            distance_to_target = self.own_ship.distance_to_target()
            current_speed = math.sqrt(self.own_ship.vx ** 2 + self.own_ship.vy ** 2)

            # 添加临时目标点信息（只在返回原航线状态时显示）
            temp_target_info = ""
            if self.own_ship.returning_to_route:
                temp_x, temp_y = self.own_ship.get_next_temp_target()
                temp_target_info = f"\nForward Target: ({temp_x:.4f}, {temp_y:.4f})\nTemp Target System: ACTIVE"
            else:
                temp_target_info = f"\nTemp Target System: INACTIVE"

            info_text = f"Status: {status}\nSpeed: {current_speed:.2f} nm/min\nDistance to Target: {distance_to_target:.1f} nm{temp_target_info}"
            # 只在主视图上显示状态信息白框
            if ax == self.ax_main:
                ax.text(0.02, 0.98, info_text, transform=ax.transAxes, va='top',
                        fontsize=9, bbox=dict(boxstyle='round', facecolor='white', alpha=0.8))

    def animate(self, frame):
        """动画更新函数"""
        try:
            # 清除并重绘
            self.ax_main.clear()
            self.ax_obs1.clear()
            self.ax_restricted.clear()
            self.ax_dynamic.clear()
            self.ax_new.clear()
            self.ax_cpa_restricted.clear()
            self.ax_cpa1.clear()
            self.ax_cpa2.clear()
            self.ax_cpa3.clear()
            self.ax_speed.clear()
            self.ax_heading.clear()
            self.setup_plots()

            # 更新仿真
            self.update_simulation()

            # 绘制环境和船舶
            for ax in [self.ax_main, self.ax_obs1, self.ax_restricted, self.ax_dynamic, self.ax_new]:
                self.draw_environment(ax)
                self.draw_ships(ax)

                if ax == self.ax_main:
                    ax.legend(loc='upper right', fontsize=8)

            # 绘制禁航区CPA图（放在第一个位置）
            if self.restricted_areas:
                # 按area_id排序，确保一致性
                sorted_areas = sorted(self.restricted_areas, key=lambda area: area.area_id)

                # 只显示第一个禁航区的距离（如果有多个，可以后续扩展）
                if len(sorted_areas) > 0:
                    area = sorted_areas[0]
                    area_id = area.area_id

                    # 获取距离历史数据
                    if area_id in self.restricted_area_distance_history:
                        time_data = self.restricted_area_distance_history[area_id][0]
                        distance_data = self.restricted_area_distance_history[area_id][1]

                        # 过滤无效值
                        valid_data = [(t, d) for t, d in zip(time_data, distance_data) if math.isfinite(d)]
                        if valid_data:
                            valid_times, valid_distances = zip(*valid_data)
                            # 将距离值从度转换为海里（1度 ≈ 60海里）- 与其他CPA图一致
                            distance_nm = [d * 60.0 for d in valid_distances]
                            self.ax_cpa_restricted.plot(valid_times, distance_nm, 'b-', linewidth=2,
                                                        label=f'Restricted Area {area_id}')

                            # 设置坐标轴范围
                            if valid_times:
                                self.ax_cpa_restricted.set_xlim(0, max(valid_times) if valid_times else 1)
                                max_dist = max(distance_nm) if distance_nm else 1
                                min_dist = min(distance_nm) if distance_nm else 0
                                # 设置Y轴范围，留出一些空间
                                y_range = max_dist - min_dist
                                if y_range < 0.01:
                                    y_range = 0.01
                                self.ax_cpa_restricted.set_ylim(min_dist - y_range * 0.1, max_dist + y_range * 0.1)

                            # 添加安全距离线（转换为海里）- 与其他CPA图一致的风格
                            # 禁航区的安全距离线（检测范围）- 橙色虚线
                            safe_distance_nm = area.safe_distance * 60.0
                            self.ax_cpa_restricted.axhline(y=safe_distance_nm, color='orange', linestyle='--',
                                                           alpha=0.5, label='Detection Range')

                            # 添加0距离线（表示进入禁航区边界）- 红色虚线
                            self.ax_cpa_restricted.axhline(y=0.0, color='r', linestyle='--',
                                                           alpha=0.5, label='Min Safe Dist')

                            # 更新标题
                            self.ax_cpa_restricted.set_title(f'Distance to Restricted Area {area_id}')
                            self.ax_cpa_restricted.legend(loc='upper right', fontsize=7)
                        else:
                            self.ax_cpa_restricted.text(0.5, 0.5, 'No distance data',
                                                        transform=self.ax_cpa_restricted.transAxes,
                                                        ha='center', va='center', fontsize=10)
                    else:
                        self.ax_cpa_restricted.text(0.5, 0.5, 'No restricted area',
                                                    transform=self.ax_cpa_restricted.transAxes,
                                                    ha='center', va='center', fontsize=10)
                else:
                    self.ax_cpa_restricted.text(0.5, 0.5, 'No restricted area',
                                                transform=self.ax_cpa_restricted.transAxes,
                                                ha='center', va='center', fontsize=10)
            else:
                self.ax_cpa_restricted.text(0.5, 0.5, 'No restricted area',
                                            transform=self.ax_cpa_restricted.transAxes,
                                            ha='center', va='center', fontsize=10)

            # 绘制CPA图
            cpa_axes = [self.ax_cpa1, self.ax_cpa2, self.ax_cpa3]
            all_obstacles = self.obstacles + self.dynamic_obstacles
            # 按ship_id排序，确保一致性
            sorted_obstacles = sorted(all_obstacles, key=lambda obs: obs.ship_id)

            for i, ax_cpa in enumerate(cpa_axes):
                if i < len(sorted_obstacles):
                    obstacle = sorted_obstacles[i]
                    obstacle_id = obstacle.ship_id

                    # 获取CPA历史数据
                    if obstacle_id in self.cpa_history:
                        time_data = self.cpa_history[obstacle_id][0]
                        cpa_data = self.cpa_history[obstacle_id][1]

                        # 过滤无效值
                        valid_data = [(t, c) for t, c in zip(time_data, cpa_data) if math.isfinite(c)]
                        if valid_data:
                            valid_times, valid_cpas = zip(*valid_data)
                            # 将CPA值从度转换为海里（1度 ≈ 60海里）
                            cpa_nm = [c * 60.0 for c in valid_cpas]
                            ax_cpa.plot(valid_times, cpa_nm, 'b-', linewidth=2,
                                        label=f'Obstacle {obstacle_id}')

                            # 设置坐标轴范围
                            if valid_times:
                                ax_cpa.set_xlim(0, max(valid_times) if valid_times else 1)
                                max_cpa = max(cpa_nm) if cpa_nm else 1
                                min_cpa = min(cpa_nm) if cpa_nm else 0
                                # 设置Y轴范围，留出一些空间
                                y_range = max_cpa - min_cpa
                                if y_range < 0.01:
                                    y_range = 0.01
                                ax_cpa.set_ylim(min_cpa - y_range * 0.1, max_cpa + y_range * 0.1)

                            # 根据障碍物类型添加相应的安全距离线（转换为海里）
                            if isinstance(obstacle, DynamicObstacleShip):
                                # 动态障碍物：红色虚线=最小安全距离，橙色虚线=检测范围
                                min_safe_dist = getattr(obstacle, 'min_safe_distance',
                                                        self.path_planner.min_safe_distance)
                                detection_range = self.path_planner.d0
                                ax_cpa.axhline(y=min_safe_dist * 60.0, color='r', linestyle='--', alpha=0.5,
                                               label='Min Safe Dist')
                                ax_cpa.axhline(y=detection_range * 60.0, color='orange', linestyle='--', alpha=0.5,
                                               label='Detection Range')
                            else:
                                # 静态障碍物：红色虚线=最小安全距离（障碍物半径），橙色虚线=检测范围
                                # 使用障碍物半径作为最小安全距离
                                min_safe_dist = obstacle.radius
                                detection_range = self.path_planner.static_safe_distance
                                ax_cpa.axhline(y=min_safe_dist * 60.0, color='r', linestyle='--', alpha=0.5,
                                               label='Min Safe Dist')
                                ax_cpa.axhline(y=detection_range * 60.0, color='orange', linestyle='--', alpha=0.5,
                                               label='Detection Range')

                            # 更新标题
                            obs_type = "Dynamic" if isinstance(obstacle, DynamicObstacleShip) else "Static"
                            ax_cpa.set_title(f'CPA with {obs_type} Obstacle {obstacle_id}')
                            ax_cpa.legend(loc='upper right', fontsize=7)
                        else:
                            ax_cpa.text(0.5, 0.5, 'No CPA data', transform=ax_cpa.transAxes,
                                        ha='center', va='center', fontsize=10)
                    else:
                        ax_cpa.text(0.5, 0.5, 'No obstacle', transform=ax_cpa.transAxes,
                                    ha='center', va='center', fontsize=10)
                else:
                    ax_cpa.text(0.5, 0.5, 'No obstacle', transform=ax_cpa.transAxes,
                                ha='center', va='center', fontsize=10)

            # 绘制速度变化图
            if len(self.speed_history) > 1:
                # 将速度从度/分钟转换为海里/小时（1度 ≈ 60海里，所以 deg/min * 60 min/hour * 60 nm/deg = deg/min * 3600 nm/hour）
                speed_nmh = [s * 3600.0 for s in self.speed_history]
                self.ax_speed.plot(self.time_history, speed_nmh, 'b-', linewidth=2, label='船舶速度')
                self.ax_speed.set_xlim(0, max(self.time_history) if self.time_history else 1)
                self.ax_speed.set_ylim(0, max(speed_nmh) * 1.1 if speed_nmh else 1)
                self.ax_speed.legend(loc='upper right', fontsize=8)

            # 绘制航向变化图
            if len(self.heading_history) > 1:
                # 绘制航向曲线并保存对象
                line_obj = self.ax_heading.plot(self.time_history, self.heading_history, 'r-', linewidth=2,
                                                label='船舶航向')
                self.heading_line = line_obj[0]  # 保存曲线对象

                self.ax_heading.set_xlim(0, max(self.time_history) if self.time_history else 1)
                self.ax_heading.set_ylim(0, 360)
                self.ax_heading.axhline(y=0, color='gray', linestyle='--', alpha=0.3, linewidth=1)
                self.ax_heading.axhline(y=90, color='gray', linestyle='--', alpha=0.3, linewidth=1)
                self.ax_heading.axhline(y=180, color='gray', linestyle='--', alpha=0.3, linewidth=1)
                self.ax_heading.axhline(y=270, color='gray', linestyle='--', alpha=0.3, linewidth=1)
                self.ax_heading.legend(loc='upper right', fontsize=8)

                new_fixed_annotations = []
                for ann in self.heading_fixed_annotations:
                    # 获取原标注的信息
                    xy = ann.xy
                    text = ann.get_text()

                    # 重新创建标注（包含经纬度信息，需要更大的偏移量）
                    new_ann = self.ax_heading.annotate(
                        text,
                        xy=xy,
                        xytext=(20, -40), textcoords='offset points',
                        bbox=dict(boxstyle='round,pad=0.5', facecolor='lightblue', alpha=0.9, edgecolor='blue'),
                        arrowprops=dict(arrowstyle='->', connectionstyle='arc3,rad=0', color='blue', lw=2),
                        fontsize=9, color='darkblue', weight='bold'
                    )
                    new_fixed_annotations.append(new_ann)

                self.heading_fixed_annotations = new_fixed_annotations

            # 显示仿真时间
            self.ax_main.text(0.02, 0.02, f'Time: {self.simulation_time:.1f} min',
                              transform=self.ax_main.transAxes, va='bottom',
                              fontsize=10, bbox=dict(boxstyle='round', facecolor='lightblue', alpha=0.8))

            # 每10帧打印一次状态
            if frame % 10 == 0:
                print(
                    f"帧 {frame}: 时间 {self.simulation_time:.1f}min, 位置 ({self.own_ship.x:.3f}, {self.own_ship.y:.3f}), 避让 {self.own_ship.avoiding}")

            # 更新所有窗口的画布
            for fig in self.all_figs:
                fig.canvas.draw_idle()

        except Exception as e:
            print(f"动画帧 {frame} 错误: {e}")
            print(f"仿真时间: {self.simulation_time}")
            if self.own_ship:
                print(
                    f"船舶状态: 位置({self.own_ship.x}, {self.own_ship.y}), 速度({self.own_ship.vx}, {self.own_ship.vy}), 避让{self.own_ship.avoiding}")
            raise

    def run_simulation(self, auto_mode=False):
        """运行仿真
        
        Args:
            auto_mode: 如果为True，自动使用默认配置，跳过所有用户输入
        """
        print("=== 本船局部路径规划仿真 ===")
        print("基于真实海图环境的APF避碰算法")
        if auto_mode:
            print("⚠️ 自动模式：使用默认配置，跳过用户输入")

        # 优先从API服务器获取路径数据，如果失败则从本地文件加载
        print(f"\n=== 尝试加载A*全局路径 ===")
        astar_path = None
        api_data = None  # 保存API数据，用于后续加载障碍物配置
        
        # 首先尝试从API服务器获取
        try:
            response = requests.get('http://localhost:5400/api/route_config', timeout=2)
            if response.status_code == 200:
                api_data = response.json()
                if 'route' in api_data and 'path' in api_data['route']:
                    astar_path = api_data['route']['path']
                    print(f"✅ 从API服务器成功加载路径: {len(astar_path)} 个航点")
                    print(f"   起点: {api_data['route'].get('start', 'N/A')}")
                    print(f"   终点: {api_data['route'].get('end', 'N/A')}")
                    print(f"   距离: {api_data['route'].get('distance', 'N/A')} 海里")
        except Exception as e:
            print(f"⚠️ 无法从API服务器获取路径数据: {e}")
            print(f"   尝试从本地文件加载...")
        
        # 如果API获取失败，尝试从本地文件加载
        if astar_path is None or len(astar_path) == 0:
            json_filename = 'route_config.json'
            json_file_path = self.find_json_file(json_filename)
            
            print(f"文件名: {json_filename}")
            if json_file_path:
                print(f"找到文件: {json_file_path}")
                astar_path = PathFileInterface.load_path_from_json(json_file_path)
            else:
                current_dir = os.getcwd()
                print(f"⚠ 未找到文件，查找位置: {os.path.join(current_dir, json_filename)}")
                astar_path = None

        # 检查路径是否成功加载
        if astar_path is None or len(astar_path) == 0:
            print(f"\n{'=' * 50}")
            print(f"✗ 错误：A*路径加载失败或路径为空！")
            print(f"{'=' * 50}")
            print(f"请确保以下条件之一：")
            print(f"  1. 通过API发送路径数据到 http://localhost:5400/api/route_config")
            print(f"  2. 或者JSON文件存在于当前目录: route_config.json")
            print(f"  3. JSON文件格式正确且包含有效路径点")
            print(f"\n程序终止运行。")
            print(f"{'=' * 50}\n")
            return None

        # 成功加载路径，提取起点和终点
        start_lon, start_lat = astar_path[0][0], astar_path[0][1]
        target_lon, target_lat = astar_path[-1][0], astar_path[-1][1]
        print(f"✓ 成功加载A*路径，包含 {len(astar_path)} 个路径点")
        print(f"  起点: ({start_lon:.4f}, {start_lat:.4f})")
        print(f"  终点: ({target_lon:.4f}, {target_lat:.4f})\n")

        # 创建本船（传入A*路径，起点和终点自动从路径中提取）
        own_ship = self.create_own_ship(start_lon, start_lat, target_lon, target_lat, global_path=astar_path)

        # 添加静态障碍船舶
        if auto_mode:
            # 自动模式：使用默认配置
            print("\n=== 静态障碍船配置（自动模式）===")
            print("使用默认的1条静态障碍船配置")
            default_static_1 = self.add_obstacle_ship(121.5, 38.2, 1, 1.0)
            print(f"\n✓ 默认静态障碍船1已添加:")
            print(f"  位置: (121.5000, 38.2000)")
            print(f"  船舶ID: 1")
            print(f"  尺寸: 1.0")
            print(f"  半径: 25.0 米")
            static_obstacle_count = 1
        else:
            # 交互模式：获取用户输入的静态障碍船信息
            print("\n=== 静态障碍船配置 ===")
            print("可以连续添加多艘静态障碍船，在任何输入时输入 'q' 退出添加")

            static_obstacle_count = 0
            while True:
                print(f"\n--- 配置静态障碍船 {static_obstacle_count + 1} ---")
                # 建议ID从1开始递增
                suggested_id = 1 + static_obstacle_count
                static_obstacle = self.get_user_input_static_obstacle(suggested_id=suggested_id)

                # 如果返回None，表示用户输入了'q'，退出循环
                if static_obstacle is None:
                    print(f"\n退出添加静态障碍船，共添加了 {static_obstacle_count} 艘")
                    break

                static_obstacle_count += 1

            # 如果用户没有添加任何静态障碍船，使用默认的1条船
            if static_obstacle_count == 0:
                print("\n用户未添加静态障碍船，使用默认的1条静态障碍船配置")
                default_static_1 = self.add_obstacle_ship(121.5, 38.2, 1, 1.0)
                print(f"\n✓ 默认静态障碍船1已添加:")
                print(f"  位置: (121.5000, 38.2000)")
                print(f"  船舶ID: 1")
                print(f"  尺寸: 1.0")
                print(f"  半径: 25.0 米")
                static_obstacle_count = 1

        print(f"\n=== 静态障碍船配置完成 ===")
        print(f"总计: {static_obstacle_count} 艘静态障碍船")

        # 添加禁航区 - 直接输入顶点
        if auto_mode:
            # 自动模式：跳过禁航区配置
            print("\n=== 禁航区配置（自动模式）===")
            print("跳过禁航区配置（使用默认：无禁航区）")
        else:
            # 交互模式：获取用户输入
            print("\n=== 禁航区配置 ===")
            try:
                polygon_area = self.get_user_input_polygon_restricted_area(suggested_id=1)
                if polygon_area:
                    print("\n✓ 禁航区已成功添加")
                else:
                    print("\n✗ 禁航区创建失败或已取消")
            except Exception as e:
                print(f"\n✗ 禁航区设置出错: {e}")
                print("跳过禁航区设置")

        # 添加动态障碍船
        if auto_mode:
            # 自动模式：尝试从API配置加载动态障碍船
            print("\n=== 动态障碍船配置（自动模式）===")
            dynamic_obstacle_count = 0
            
            # 尝试从API配置数据加载动态障碍船
            if api_data:
                print("尝试从API配置加载动态障碍船...")
                dynamic_obstacle_count = self.load_dynamic_obstacles_from_config(api_data)
                if dynamic_obstacle_count > 0:
                    print(f"✅ 从API配置成功加载 {dynamic_obstacle_count} 艘动态障碍船")
                else:
                    print("⚠️ API配置中未找到动态障碍船数据")
            else:
                print("跳过动态障碍船配置（使用默认：无动态障碍船）")
        else:
            # 交互模式：获取用户输入的动态障碍船信息
            print("\n=== 动态障碍船配置 ===")
            print("可以连续添加多艘动态障碍船，在任何输入时输入 'q' 退出添加")

            dynamic_obstacle_count = 0
            while True:
                print(f"\n--- 配置动态障碍船 {dynamic_obstacle_count + 1} ---")
                # 建议ID从100开始递增，避免与静态障碍物ID冲突
                suggested_id = 100 + dynamic_obstacle_count
                dynamic_obstacle = self.get_user_input_dynamic_obstacle(suggested_id=suggested_id)

                # 如果返回None，表示用户输入了'q'，退出循环
                if dynamic_obstacle is None:
                    print(f"\n退出添加动态障碍船，共添加了 {dynamic_obstacle_count} 艘")
                    break

                dynamic_obstacle_count += 1

            # 用户没有添加动态障碍船时，不使用默认船只
            if dynamic_obstacle_count == 0:
                print("\n用户未添加动态障碍船")

        print(f"\n=== 动态障碍船配置完成 ===")
        print(f"总计: {dynamic_obstacle_count} 艘动态障碍船")

        # 打印配置总结
        print(f"\n{'=' * 50}")
        print(f"配置总结:")
        print(f"  - 静态障碍船: {static_obstacle_count} 艘")
        print(f"  - 禁航区: {len(self.restricted_areas)} 个")
        print(f"  - 动态障碍船: {dynamic_obstacle_count} 艘")
        print(f"{'=' * 50}\n")

        # 运行仿真但不显示matplotlib窗口
        print("\n开始运行仿真计算...")
        result_text = []
        result_text.append("=" * 60)
        result_text.append("APF避碰仿真结果")
        result_text.append("=" * 60)
        result_text.append(f"\n路径信息:")
        result_text.append(f"  - 起点: ({start_lon:.6f}, {start_lat:.6f})")
        result_text.append(f"  - 终点: ({target_lon:.6f}, {target_lat:.6f})")
        result_text.append(f"  - 路径点数: {len(astar_path)}")
        result_text.append(f"\n障碍物配置:")
        result_text.append(f"  - 静态障碍船: {static_obstacle_count} 艘")
        result_text.append(f"  - 禁航区: {len(self.restricted_areas)} 个")
        result_text.append(f"  - 动态障碍船: {dynamic_obstacle_count} 艘")
        
        # 运行仿真循环
        try:
            print(f"开始仿真 (时间步长: {self.dt}分钟, 运行直到到达目标)")
            
            frame = 0
            max_iterations = 100000  # 最大迭代次数，防止死循环
            
            while frame < max_iterations:
                # 检查是否到达目标
                if self.own_ship:
                    target_distance = math.sqrt((self.own_ship.original_target_x - self.own_ship.x) ** 2 +
                                              (self.own_ship.original_target_y - self.own_ship.y) ** 2)
                    if target_distance < self.path_planner.d_goal:
                        print(f"✅ 船舶已到达终点！距离目标: {target_distance:.4f}")
                        break
                
                # 只有在有显示窗口时才调用animate（它会更新图形）
                # 如果没有显示窗口，我们只运行计算逻辑
                if self.create_display and self.ax_main is not None:
                    self.animate(frame)
                else:
                    # 无显示模式：只运行计算，不更新图形
                    self.update_simulation()
                # 注意：时间更新在 update_simulation() 内部完成，这里不需要重复更新
                
                # 每100步输出一次进度
                if frame % 100 == 0:
                    print(f"仿真进度: 时间: {self.simulation_time:.2f}分钟, 步数: {frame}")
                
                frame += 1
            
            if frame >= max_iterations:
                print(f"⚠️ 达到最大迭代次数 {max_iterations}，仿真停止")
            
            # 收集最终结果
            result_text.append(f"\n仿真完成:")
            result_text.append(f"  - 总仿真时间: {self.simulation_time:.2f} 分钟")
            result_text.append(f"  - 总步数: {frame}")
            result_text.append(f"  - 时间步长: {self.dt:.3f} 分钟")
            
            if self.own_ship:
                # 计算实际速度（度/分钟转换为海里/小时）
                actual_speed_nmh = math.sqrt(self.own_ship.vx ** 2 + self.own_ship.vy ** 2) * 3600.0
                result_text.append(f"\n本船最终状态:")
                result_text.append(f"  - 位置: ({self.own_ship.x:.6f}, {self.own_ship.y:.6f})")
                result_text.append(f"  - 速度: {actual_speed_nmh:.2f} 海里/小时")
                result_text.append(f"  - 航向: {math.degrees(self.own_ship.heading):.2f}°")
                result_text.append(f"  - 是否避让: {'是' if self.own_ship.avoiding else '否'}")
            
            if len(self.speed_history) > 0:
                # 将速度从度/分钟转换为海里/小时
                speed_nmh = [s * 3600.0 for s in self.speed_history]
                result_text.append(f"\n速度统计:")
                result_text.append(f"  - 最大速度: {max(speed_nmh):.2f} 海里/小时")
                result_text.append(f"  - 最小速度: {min(speed_nmh):.2f} 海里/小时")
                result_text.append(f"  - 平均速度: {sum(speed_nmh) / len(speed_nmh):.2f} 海里/小时")
            
            if len(self.heading_history) > 0:
                result_text.append(f"\n航向统计:")
                result_text.append(f"  - 最大航向: {max(self.heading_history):.2f}°")
                result_text.append(f"  - 最小航向: {min(self.heading_history):.2f}°")
                result_text.append(f"  - 平均航向: {sum(self.heading_history) / len(self.heading_history):.2f}°")
            
            result_text.append("\n" + "=" * 60)
            
            # 准备轨迹数据
            trajectory_data = None
            if self.own_ship and len(self.own_ship.path_x) > 0 and len(self.own_ship.path_y) > 0:
                # 将轨迹点组合成 (x, y) 格式
                trajectory_points = [[float(x), float(y)] for x, y in zip(self.own_ship.path_x, self.own_ship.path_y)]
                
                # 保存轨迹到JSON文件（放在脚本所在目录，避免工作目录变化导致失败）
                trajectory_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'apf_trajectory.json')
                try:
                    metadata = {
                        'simulation_time': self.simulation_time,
                        'total_frames': frame,
                        'start_point': [float(self.own_ship.start_x), float(self.own_ship.start_y)],
                        'end_point': [float(self.own_ship.x), float(self.own_ship.y)],
                        'original_target': [float(self.own_ship.original_target_x), float(self.own_ship.original_target_y)],
                        'timestamp': datetime.now().isoformat()
                    }
                    PathFileInterface.save_path_to_json(trajectory_points, trajectory_file, metadata)
                    result_text.append(f"\n轨迹已保存到: {trajectory_file}")
                    print(f"📄 APF轨迹保存成功: {trajectory_file} (点数: {len(trajectory_points)})")
                except Exception as e:
                    print(f"⚠️ 保存轨迹文件失败: {e}")
                
                trajectory_data = {
                    'points': trajectory_points,
                    'total_points': len(trajectory_points),
                    'start_point': [float(self.own_ship.start_x), float(self.own_ship.start_y)],
                    'end_point': [float(self.own_ship.x), float(self.own_ship.y)],
                    'original_target': [float(self.own_ship.original_target_x), float(self.own_ship.original_target_y)]
                }

                result_text.append("\n轨迹点数据（完整列表）:")
                result_text.append(json.dumps(trajectory_points, ensure_ascii=False, indent=2))
            
            return {
                'status': 'success',
                'result_text': '\n'.join(result_text),
                'simulation_time': self.simulation_time,
                'total_frames': frame,
                'trajectory': trajectory_data,  # 添加轨迹数据
                'own_ship': {
                    'final_position': [self.own_ship.x, self.own_ship.y] if self.own_ship else None,
                    'final_speed': math.sqrt(self.own_ship.vx ** 2 + self.own_ship.vy ** 2) * 3600.0 if self.own_ship else None,
                    'final_heading': math.degrees(self.own_ship.heading) if self.own_ship else None,
                    'avoiding': self.own_ship.avoiding if self.own_ship else False
                } if self.own_ship else None,
                'statistics': {
                    'max_speed': max([s * 3600.0 for s in self.speed_history]) if self.speed_history else None,
                    'min_speed': min([s * 3600.0 for s in self.speed_history]) if self.speed_history else None,
                    'avg_speed': sum([s * 3600.0 for s in self.speed_history]) / len(self.speed_history) if self.speed_history else None,
                    'max_heading': max(self.heading_history) if self.heading_history else None,
                    'min_heading': min(self.heading_history) if self.heading_history else None,
                    'avg_heading': sum(self.heading_history) / len(self.heading_history) if self.heading_history else None
                }
            }
        except Exception as e:
            error_msg = f"仿真运行出错: {str(e)}"
            print(error_msg)
            import traceback
            traceback.print_exc()
            return {
                'status': 'error',
                'result_text': error_msg + '\n' + traceback.format_exc(),
                'error': str(e)
            }
    
    def run_simulation_without_display(self):
        """运行仿真但不显示matplotlib窗口，返回结果数据（非交互模式，自动使用默认配置）"""
        return self.run_simulation(auto_mode=True)


# ==================== Flask API 服务器 ====================

app = Flask(__name__)
CORS(app) 

route_config_data = None
simulation_instance = None
simulation_running = False
simulation_thread = None
simulation_result = None  

@app.route('/api/health', methods=['GET'])
def health_check():
    """健康检查端点"""
    return jsonify({
        'status': 'ok',
        'message': 'APF 避碰计算服务器运行正常',
        'port': 5400
    })

@app.route('/api/test', methods=['GET'])
def test():
    """测试端点"""
    return jsonify({
        'status': 'success',
        'message': 'API 测试成功'
    })

@app.route('/api/route_config', methods=['POST'])
def receive_route_config():
    """接收路径配置数据"""
    global route_config_data
    try:
        data = request.get_json()
        route_config_data = data
        print(f"\n✅ 收到路径配置数据:")
        print(f"   - 版本: {data.get('version', 'N/A')}")
        if 'route' in data:
            route = data['route']
            print(f"   - 起点: {route.get('start', 'N/A')}")
            print(f"   - 终点: {route.get('end', 'N/A')}")
            print(f"   - 航点数: {route.get('waypoints', 'N/A')}")
            print(f"   - 距离: {route.get('distance', 'N/A')} 海里")
        
        if 'obstacles' in data:
            obstacles = data['obstacles']
            dynamic_count = len(obstacles.get('dynamic_ships', []))
            static_count = len(obstacles.get('static_ships', []))
            restricted_count = len(obstacles.get('restricted_areas', []))
            print(f"   - 动态障碍船: {dynamic_count} 艘")
            print(f"   - 静态障碍船: {static_count} 艘")
            print(f"   - 禁航区: {restricted_count} 个")
            
            if dynamic_count > 0:
                print(f"\n   动态障碍船详情:")
                for ship in obstacles.get('dynamic_ships', []):
                    print(f"     - ID:{ship.get('id')}, 位置:({ship.get('lon')}, {ship.get('lat')}), "
                          f"航速:{ship.get('speed')}节, 航向:{ship.get('heading')}°")
        
        return jsonify({
            'status': 'success',
            'message': '路径配置数据已接收并保存',
            'waypoints': route.get('waypoints', 0) if 'route' in data else 0
        })
    except Exception as e:
        print(f"❌ 接收路径配置数据失败: {e}")
        return jsonify({
            'status': 'error',
            'message': str(e)
        }), 400

@app.route('/api/route_config', methods=['GET'])
def get_route_config():
    """获取路径配置数据"""
    global route_config_data
    if route_config_data is None:
        return jsonify({
            'status': 'error',
            'message': '路径配置数据不存在，请先发送路径数据'
        }), 404
    return jsonify(route_config_data)

@app.route('/api/run_simulation', methods=['POST'])
def run_simulation_api():
    """通过API触发运行仿真"""
    global simulation_instance, simulation_running, simulation_thread, simulation_result
    
    # 检查路径数据是否存在
    if route_config_data is None:
        return jsonify({
            'status': 'error',
            'message': '路径配置数据不存在，请先发送路径数据'
        }), 400
    
    # 如果仿真正在运行，先停止
    if simulation_running and simulation_instance is not None:
        try:
            # 尝试关闭matplotlib窗口
            import matplotlib.pyplot as plt
            for fig in simulation_instance.all_figs:
                plt.close(fig)
        except:
            pass
        simulation_running = False
    
    # 重置仿真结果（确保新仿真开始时清空旧结果）
    simulation_result = None
    
    # 在新线程中运行仿真，避免阻塞API服务器
    def run_sim_in_thread():
        global simulation_instance, simulation_running, simulation_result
        try:
            simulation_running = True
            simulation_result = None  # 确保开始时清空结果
            print("\n" + "=" * 60)
            print("🚀 开始运行APF避碰仿真")
            print("=" * 60)
            
            # 创建新的仿真实例（不显示matplotlib窗口）
            simulation_instance = LocalAvoidanceSimulation(create_display=False)
            result = simulation_instance.run_simulation_without_display()
            
            # 保存结果
            simulation_result = result
            
            print(f"   结果状态: {result.get('status', 'unknown')}")
            print(f"   结果文本长度: {len(result.get('result_text', ''))} 字符")
            simulation_running = False  # 确保在保存结果后设置状态为False
            print(f"   simulation_running 已设置为: {simulation_running}")
            print(f"   simulation_result 是否为空: {simulation_result is None}")
        except Exception as e:
            import traceback
            traceback.print_exc()
            # 设置错误结果
            simulation_result = {
                'status': 'error',
                'result_text': f'仿真运行失败: {str(e)}\n\n{traceback.format_exc()}',
                'error': str(e)
            }
            simulation_running = False  # 确保在出错时也设置状态为False
            print(f"   错误状态已设置: simulation_running={simulation_running}, result={simulation_result.get('status')}")
    
    # 启动仿真线程
    simulation_thread = threading.Thread(target=run_sim_in_thread, daemon=True)
    simulation_thread.start()
    
    return jsonify({
        'status': 'success',
        'message': '仿真已启动，正在后台运行',
        'note': '请稍候，仿真完成后结果将自动更新'
    })

@app.route('/api/simulation_status', methods=['GET'])
def get_simulation_status():
    """获取仿真运行状态和结果"""
    global simulation_running, simulation_result
    
    # 调试信息（仅在开发时使用）
    print(f"[状态检查] simulation_running={simulation_running}, simulation_result={'存在' if simulation_result is not None else 'None'}")
    
    # 如果仿真已完成且有结果，状态应该是 'finished' 或 'error'
    if not simulation_running and simulation_result is not None:
        # 根据结果状态设置响应
        result_status = simulation_result.get('status', 'unknown')
        if result_status == 'success':
            response = {
                'status': 'finished',
                'message': '仿真已完成',
                'result': simulation_result
            }
        elif result_status == 'error':
            response = {
                'status': 'error',
                'message': '仿真运行出错',
                'result': simulation_result
            }
        else:
            response = {
                'status': 'stopped',
                'message': '仿真已停止',
                'result': simulation_result
            }
    elif simulation_running:
        # 仿真正在运行
        response = {
            'status': 'running',
            'message': '仿真正在运行中...'
        }
    else:
        # 仿真未运行且无结果
        response = {
            'status': 'stopped',
            'message': '仿真未运行'
        }
    
    return jsonify(response)

@app.route('/api/trajectory', methods=['GET'])
def get_trajectory():
    """获取仿真轨迹数据"""
    global simulation_result
    
    if simulation_result is None:
        return jsonify({
            'status': 'error',
            'message': '仿真结果不存在，请先运行仿真'
        }), 404
    
    trajectory = simulation_result.get('trajectory')
    if trajectory is None:
        return jsonify({
            'status': 'error',
            'message': '轨迹数据不存在'
        }), 404
    
    return jsonify({
        'status': 'success',
        'trajectory': trajectory
    })

@app.route('/api/trajectory_file', methods=['GET'])
def get_trajectory_file():
    """获取轨迹JSON文件"""
    trajectory_file = 'apf_trajectory.json'
    
    if not os.path.exists(trajectory_file):
        return jsonify({
            'status': 'error',
            'message': '轨迹文件不存在'
        }), 404
    
    try:
        with open(trajectory_file, 'r', encoding='utf-8') as f:
            trajectory_data = json.load(f)
        return jsonify({
            'status': 'success',
            'data': trajectory_data
        })
    except Exception as e:
        return jsonify({
            'status': 'error',
            'message': f'读取轨迹文件失败: {str(e)}'
        }), 500

def run_flask_server():
    print("=" * 60)
    print(f"📡 服务器地址: http://localhost:5400")
    print(f"🔍 健康检查: http://localhost:5400/api/health")
    app.run(host='0.0.0.0', port=5400, debug=False, use_reloader=False)

if __name__ == "__main__":

    
    # 在单独线程中运行 Flask 服务器，避免阻塞
    flask_thread = threading.Thread(target=run_flask_server, daemon=True)
    flask_thread.start()
    
    # 等待服务器启动
    import time
    time.sleep(1)
    
    print("监听端口 5400")

    
    # 保持主线程运行
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print(" 服务器已关闭")





