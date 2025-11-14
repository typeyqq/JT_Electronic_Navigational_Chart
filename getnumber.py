import pymysql
import random
import math
from datetime import datetime, timedelta
import time

# MySQL数据库配置
DB_CONFIG = {
    'host': 'localhost',
    'user': 'root',
    'password': '004399',
    'db': 'myl80',
    'charset': 'utf8mb4',
    'cursorclass': pymysql.cursors.DictCursor
}

# 大连附近海域的航道区域定义
# 基于大连湾和黄海北部的实际海域坐标
DALIAN_WAYPOINTS = [
    # 大连湾航道1
    (121.650000, 38.900000),  # 起始点1 - 大连湾外
    (121.700000, 38.880000),  # 航点1
    (121.750000, 38.860000),  # 航点2
    (121.800000, 38.840000),  # 航点3
    (121.850000, 38.820000),  # 航点4
    (121.900000, 38.800000),  # 终点1 - 接近大连港
    
    # 大连湾航道2
    (121.500000, 38.950000),  # 起始点2
    (121.600000, 38.930000),  # 航点5
    (121.700000, 38.910000),  # 航点6
    (121.800000, 38.890000),  # 航点7
    (121.900000, 38.870000),  # 航点8
    (122.000000, 38.850000),  # 终点2
    
    # 渤海海峡航道
    (121.300000, 38.700000),  # 起始点3
    (121.400000, 38.680000),  # 航点9
    (121.500000, 38.660000),  # 航点10
    (121.600000, 38.640000),  # 航点11
    (121.700000, 38.620000),  # 航点12
    (121.800000, 38.600000),  # 终点3
    
    # 大连东部海域航道
    (122.000000, 38.950000),  # 起始点4
    (122.100000, 38.930000),  # 航点13
    (122.200000, 38.910000),  # 航点14
    (122.300000, 38.890000),  # 航点15
    (122.400000, 38.870000),  # 航点16
    (122.500000, 38.850000),  # 终点4
]

class VesselDataGenerator:
    def __init__(self):
        self.db = None
        self.cursor = None
        self.vessels_count = 5  # 生成的船舶数量
        self.points_per_vessel = 100  # 每条船舶的轨迹点数量
        
    def connect_db(self):
        """连接到MySQL数据库"""
        try:
            self.db = pymysql.connect(**DB_CONFIG)
            self.cursor = self.db.cursor()
            print("成功连接到MySQL数据库")
            return True
        except Exception as e:
            print(f"数据库连接失败: {e}")
            return False
    
    def disconnect_db(self):
        """关闭数据库连接"""
        if self.cursor:
            self.cursor.close()
        if self.db:
            self.db.close()
        print("数据库连接已关闭")
    
    def create_tables(self):
        """创建所需的数据表（如果不存在）"""
        try:
            # 创建vessels表
            self.cursor.execute('''
            CREATE TABLE IF NOT EXISTS vessels (
                mmsi INTEGER PRIMARY KEY,
                vessel_name VARCHAR(100),
                ship_type INTEGER,
                length INTEGER,
                width INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            ''')
            
            # 创建vessel_positions表
            self.cursor.execute('''
            CREATE TABLE IF NOT EXISTS vessel_positions (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                mmsi INTEGER NOT NULL,
                timestamp TIMESTAMP NOT NULL,
                longitude NUMERIC(9,6) NOT NULL,
                latitude NUMERIC(8,6) NOT NULL,
                sog NUMERIC(4,1),
                cog NUMERIC(4,1),
                heading INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            ''')
            
            # 创建alerts表
            self.cursor.execute('''
            CREATE TABLE IF NOT EXISTS alerts (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                mmsi INTEGER NOT NULL,
                alert_type VARCHAR(50),
                title VARCHAR(200),
                description TEXT,
                longitude NUMERIC(9,6),
                latitude NUMERIC(8,6),
                timestamp TIMESTAMP NOT NULL,
                is_acknowledged BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            ''')
            
            self.db.commit()
            print("数据库表创建/验证成功")
            return True
        except Exception as e:
            print(f"创建表失败: {e}")
            self.db.rollback()
            return False
    
    def is_position_on_land(self, lon, lat):
        """简单判断位置是否在岸上
           基于大连海域的大致轮廓进行判断
        """
        # 大连市区的大致坐标范围（作为陆地判断参考）
        # 实际应用中应使用更精确的海岸线数据
        dalian_city_limits = [
            # 大连市区大致边界点
            (121.500000, 38.900000),
            (121.700000, 38.900000),
            (121.700000, 39.000000),
            (121.500000, 39.000000),
        ]
        
        # 判断是否在陆地区域内（简单矩形判断）
        if (121.45 <= lon <= 121.85 and 38.85 <= lat <= 39.10):
            return True
            
        # 其他已知的陆地区域
        # 大连湾北部陆地
        if (121.75 <= lon <= 121.95 and 38.95 <= lat <= 39.15):
            return True
            
        # 金州湾附近陆地
        if (121.25 <= lon <= 121.60 and 38.80 <= lat <= 39.05):
            return True
            
        return False
    
    def generate_vessel_data(self, vessel_index):
        """生成船舶基本信息"""
        # 船舶类型定义
        ship_types = {
            1: "杂货船",
            3: "拖船",
            5: "客船",
            7: "渔船",
            9: "其他类型"
        }
        
        ship_type = random.choice(list(ship_types.keys()))
        
        # 根据船舶类型生成合理的尺寸
        if ship_type == 1:  # 杂货船
            length = random.randint(80, 150)
            width = random.randint(12, 25)
        elif ship_type == 3:  # 拖船
            length = random.randint(30, 60)
            width = random.randint(8, 15)
        elif ship_type == 5:  # 客船
            length = random.randint(100, 200)
            width = random.randint(15, 30)
        elif ship_type == 7:  # 渔船
            length = random.randint(20, 50)
            width = random.randint(5, 10)
        else:  # 其他类型
            length = random.randint(50, 100)
            width = random.randint(10, 20)
        
        # 为不同船舶生成不同的MMSI
        mmsi = 100000000 + vessel_index + 1
        
        vessel_data = {
            'mmsi': mmsi,
            'vessel_name': f"船舶-{vessel_index + 1}",
            'ship_type': ship_type,
            'length': length,
            'width': width
        }
        
        return vessel_data
    
    def add_noise_to_position(self, lon, lat, noise_level=0.001):
        """为坐标添加随机噪声，模拟真实轨迹"""
        noise_lon = random.uniform(-noise_level, noise_level)
        noise_lat = random.uniform(-noise_level, noise_level)
        return lon + noise_lon, lat + noise_lat
    
    def generate_trajectory_points(self, mmsi, num_points=100):
        """生成船舶轨迹点，基于大连海域航道，并实现合理的船舶运动逻辑"""
        points = []
        
        # 随机选择一条大连海域的航道路线
        route_start = random.choice([0, 6, 12, 18])
        waypoints = DALIAN_WAYPOINTS[route_start:route_start+6]
        
        # 为每个航点添加随机波动，使每次生成的轨迹都不同
        fluctuated_waypoints = []
        for lon, lat in waypoints:
            # 起始点和终点的波动范围稍大，中间点波动范围较小
            if waypoints.index((lon, lat)) == 0 or waypoints.index((lon, lat)) == len(waypoints) - 1:
                # 起始点和终点：更大的波动范围
                fluctuation = random.uniform(0.005, 0.02)  # 0.5-2公里范围
            else:
                # 中间点：较小的波动范围
                fluctuation = random.uniform(0.001, 0.005)  # 100米-500米范围
            
            # 随机方向的波动
            lon_fluctuation = random.uniform(-fluctuation, fluctuation)
            lat_fluctuation = random.uniform(-fluctuation, fluctuation)
            
            # 确保波动后的点不在陆地上
            new_lon = lon + lon_fluctuation
            new_lat = lat + lat_fluctuation
            
            # 如果在陆地上，调整波动方向
            if self.is_position_on_land(new_lon, new_lat):
                # 反向调整
                new_lon = lon - lon_fluctuation
                new_lat = lat - lat_fluctuation
                
                # 再次检查，如果仍然在陆地上，使用较小的波动
                if self.is_position_on_land(new_lon, new_lat):
                    new_lon = lon
                    new_lat = lat
            
            fluctuated_waypoints.append((
                round(new_lon, 6),
                round(new_lat, 6)
            ))
        
        # 船舶运动状态初始化
        current_speed = random.uniform(3.0, 15.0)  # 初始速度（3-15节）
        acceleration = 0
        base_cog = random.uniform(0.0, 359.9)
        
        # 生成轨迹点，固定数量
        for i in range(num_points):
            # 计算在航道上的位置比例
            progress = i / (num_points - 1)
            waypoint_index = min(int(progress * (len(fluctuated_waypoints) - 1)), len(fluctuated_waypoints) - 2)
            segment_progress = (progress * (len(fluctuated_waypoints) - 1)) - waypoint_index
            
            # 线性插值计算当前位置
            start_lon, start_lat = fluctuated_waypoints[waypoint_index]
            end_lon, end_lat = fluctuated_waypoints[waypoint_index + 1]
            
            lon = start_lon + (end_lon - start_lon) * segment_progress
            lat = start_lat + (end_lat - start_lat) * segment_progress
            
            # 添加随机噪声，让轨迹更自然
            noise_level = random.uniform(0.0005, 0.002)
            lon, lat = self.add_noise_to_position(lon, lat, noise_level)
            
            # 确保点不在陆地上
            while self.is_position_on_land(lon, lat):
                # 调整位置直到不在陆地上
                lon, lat = self.add_noise_to_position(lon, lat, noise_level)
            
            # 实现合理的船舶运动逻辑
            # 1. 直行段：速度相对稳定，航向变化小
            # 2. 拐弯段：速度略有降低，航向变化较大
            # 3. 随机的加减速
            
            # 判断是否在弯道区域
            is_curved_section = False
            if waypoint_index > 0 and waypoint_index < len(fluctuated_waypoints) - 2:
                # 计算前后航点形成的夹角，判断是否为弯道
                prev_lon, prev_lat = fluctuated_waypoints[waypoint_index - 1]
                curr_lon, curr_lat = fluctuated_waypoints[waypoint_index]
                next_lon, next_lat = fluctuated_waypoints[waypoint_index + 1]
                
                # 计算向量
                vec1 = (curr_lon - prev_lon, curr_lat - prev_lat)
                vec2 = (next_lon - curr_lon, next_lat - curr_lat)
                
                # 计算向量夹角的余弦值
                dot_product = vec1[0]*vec2[0] + vec1[1]*vec2[1]
                mag1 = math.sqrt(vec1[0]**2 + vec1[1]** 2)
                mag2 = math.sqrt(vec2[0]**2 + vec2[1]** 2)
                
                if mag1 > 0 and mag2 > 0:
                    cos_theta = dot_product / (mag1 * mag2)
                    # 限制在有效范围内
                    cos_theta = max(-1, min(1, cos_theta))
                    theta = math.acos(cos_theta)
                    
                    # 如果夹角小于160度，认为是弯道
                    if theta > math.radians(20):  # 20度相当于160度的补角
                        is_curved_section = True
            
            # 根据区域类型调整速度和航向
            if is_curved_section:
                # 弯道：速度降低，航向变化较大
                target_speed = random.uniform(3.0, 10.0)
                acceleration = random.uniform(-0.2, 0.2)  # 加速度变化
                
                # 计算理想航向（沿着航道方向）
                if i < num_points - 1:
                    next_lon_interp = start_lon + (end_lon - start_lon) * min(segment_progress + 0.05, 1.0)
                    next_lat_interp = start_lat + (end_lat - start_lat) * min(segment_progress + 0.05, 1.0)
                    
                    # 计算航向角度
                    delta_lon = next_lon_interp - lon
                    delta_lat = next_lat_interp - lat
                    course = math.degrees(math.atan2(delta_lon, delta_lat))
                    if course < 0:
                        course += 360
                    
                    # 弯道处航向变化较大但平滑
                    base_cog = base_cog * 0.8 + course * 0.2 + random.uniform(-5, 5)
            else:
                # 直行段：速度相对稳定，航向变化小
                target_speed = random.uniform(8.0, 18.0)
                acceleration = random.uniform(-0.1, 0.1)  # 加速度变化较小
                
                # 直行段航向变化小
                base_cog = base_cog + random.uniform(-2, 2)
            
            # 限制航向在0-359.9范围内
            if base_cog < 0:
                base_cog += 360
            elif base_cog > 359.9:
                base_cog -= 360
            
            # 平滑调整速度
            current_speed = current_speed + acceleration
            # 限制速度在合理范围内 (实际船舶速度上限通常为25节)
            current_speed = max(2.0, min(25.0, current_speed))
            
            # 航向和船首向基本一致，但有小的差异
            heading = round(base_cog + random.uniform(-2, 2))
            if heading < 0:
                heading += 360
            elif heading >= 360:
                heading -= 360
            
            # 生成时间戳（基于当前时间，每秒一个点）
            timestamp = datetime.now() - timedelta(seconds=num_points - i)
            
            # 计算与前一个点的距离，如果是第一个点则直接添加
            if i > 0:
                prev_point = points[-1]
                # 计算两点之间的地球表面距离（简化版，单位：海里）
                # 1度经度约等于60海里 * cos(latitude)
                # 1度纬度约等于60海里
                delta_lon = lon - prev_point['longitude']
                delta_lat = lat - prev_point['latitude']
                
                # 计算实际距离（海里）
                avg_lat = (prev_point['latitude'] + lat) / 2
                distance_nm = math.sqrt(
                    (delta_lat * 60) ** 2 + 
                    (delta_lon * 60 * math.cos(math.radians(avg_lat))) ** 2
                )
                
                # 计算时间间隔（小时）
                time_interval_hours = 1 / 3600  # 假设每秒钟一个点
                
                # 计算理论上的最大距离（速度*时间）
                max_distance_nm = current_speed * time_interval_hours
                
                # 如果实际距离超过理论最大距离的2倍，则重新生成这个点
                if distance_nm > max_distance_nm * 2:
                    # 使用前一个点的信息和合理的航向/速度重新计算当前点
                    prev_lon = prev_point['longitude']
                    prev_lat = prev_point['latitude']
                    prev_cog = prev_point['cog']
                    
                    # 根据航向和速度计算新的位置
                    # 将角度转换为弧度
                    rad_cog = math.radians(prev_cog)
                    
                    # 计算在给定时间内应该移动的距离
                    adjusted_distance_nm = max_distance_nm * 0.8  # 使用80%的理论最大值
                    
                    # 计算新的经纬度
                    lon = prev_lon + (adjusted_distance_nm / (60 * math.cos(math.radians(prev_lat)))) * math.sin(rad_cog)
                    lat = prev_lat + (adjusted_distance_nm / 60) * math.cos(rad_cog)
                    
                    # 确保点不在陆地上
                    while self.is_position_on_land(lon, lat):
                        lon, lat = self.add_noise_to_position(lon, lat, noise_level * 0.5)
            
            points.append({
                'mmsi': mmsi,
                'timestamp': timestamp,
                'longitude': round(lon, 6),
                'latitude': round(lat, 6),
                'sog': round(current_speed, 1),
                'cog': round(base_cog, 1),
                'heading': heading
            })
        
        return points
    
    def generate_alert(self, position_data):
        """随机生成报警数据"""
        # 20%的概率生成报警（每条船舶可能有20个报警）
        if random.random() > 0.2:
            return None
        
        alert_types = [
            ('collision', '碰撞风险', '船舶接近危险距离'),
            ('deviation', '偏离航道', '船舶偏离预定航线'),
            ('area', '区域警告', '进入限制区域'),
            ('speed', '超速警告', '船舶航行速度异常'),
            ('maneuver', '操纵异常', '船舶航向变化异常')
        ]
        
        alert_type, title, description = random.choice(alert_types)
        
        alert = {
            'mmsi': position_data['mmsi'],
            'alert_type': alert_type,
            'title': title,
            'description': description,
            'longitude': position_data['longitude'],
            'latitude': position_data['latitude'],
            'timestamp': position_data['timestamp'],
            'is_acknowledged': False
        }
        
        return alert
    
    def insert_vessel_data(self, vessel_data):
        """插入船舶基本信息"""
        try:
            # 先检查是否存在，如果存在则更新
            self.cursor.execute("SELECT * FROM vessels WHERE mmsi = %s", (vessel_data['mmsi'],))
            if self.cursor.fetchone():
                self.cursor.execute('''
                UPDATE vessels SET vessel_name = %s, ship_type = %s, length = %s, width = %s 
                WHERE mmsi = %s
                ''', (
                    vessel_data['vessel_name'],
                    vessel_data['ship_type'],
                    vessel_data['length'],
                    vessel_data['width'],
                    vessel_data['mmsi']
                ))
                print(f"更新船舶信息: MMSI={vessel_data['mmsi']}")
            else:
                self.cursor.execute('''
                INSERT INTO vessels (mmsi, vessel_name, ship_type, length, width)
                VALUES (%s, %s, %s, %s, %s)
                ''', (
                    vessel_data['mmsi'],
                    vessel_data['vessel_name'],
                    vessel_data['ship_type'],
                    vessel_data['length'],
                    vessel_data['width']
                ))
                print(f"插入船舶信息: MMSI={vessel_data['mmsi']}")
            
            self.db.commit()
            return True
        except Exception as e:
            print(f"插入船舶信息失败: {e}")
            self.db.rollback()
            return False
    
    def insert_position_data(self, position_data):
        """插入船舶位置数据"""
        try:
            self.cursor.execute('''
            INSERT INTO vessel_positions (mmsi, timestamp, longitude, latitude, sog, cog, heading)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ''', (
                position_data['mmsi'],
                position_data['timestamp'],
                position_data['longitude'],
                position_data['latitude'],
                position_data['sog'],
                position_data['cog'],
                position_data['heading']
            ))
            return True
        except Exception as e:
            print(f"插入位置数据失败: {e}")
            self.db.rollback()
            return False
    
    def insert_alert_data(self, alert_data):
        """插入报警数据"""
        try:
            self.cursor.execute('''
            INSERT INTO alerts (mmsi, alert_type, title, description, longitude, latitude, timestamp, is_acknowledged)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ''', (
                alert_data['mmsi'],
                alert_data['alert_type'],
                alert_data['title'],
                alert_data['description'],
                alert_data['longitude'],
                alert_data['latitude'],
                alert_data['timestamp'],
                alert_data['is_acknowledged']
            ))
            print(f"插入报警信息: {alert_data['alert_type']}")
            return True
        except Exception as e:
            print(f"插入报警信息失败: {e}")
            self.db.rollback()
            return False
    
    def verify_data(self, total_vessels):
        """验证数据是否成功插入"""
        try:
            total_vessel_count = 0
            total_position_count = 0
            total_alert_count = 0
            
            for i in range(total_vessels):
                mmsi = 100000000 + i + 1
                
                # 验证船舶信息
                self.cursor.execute("SELECT COUNT(*) as count FROM vessels WHERE mmsi = %s", (mmsi,))
                vessel_count = self.cursor.fetchone()['count']
                total_vessel_count += vessel_count
                
                # 验证位置数据
                self.cursor.execute("SELECT COUNT(*) as count FROM vessel_positions WHERE mmsi = %s", (mmsi,))
                position_count = self.cursor.fetchone()['count']
                total_position_count += position_count
                
                # 验证报警数据
                self.cursor.execute("SELECT COUNT(*) as count FROM alerts WHERE mmsi = %s", (mmsi,))
                alert_count = self.cursor.fetchone()['count']
                total_alert_count += alert_count
                
                print(f"船舶 {i+1} (MMSI: {mmsi}): 位置点 {position_count}, 报警 {alert_count}")
            
            print(f"\n数据验证结果:")
            print(f"总船舶信息记录数: {total_vessel_count}/{total_vessels}")
            print(f"总位置数据记录数: {total_position_count}/{total_vessels * self.points_per_vessel}")
            print(f"总报警数据记录数: {total_alert_count}")
            
            return total_vessel_count == total_vessels and total_position_count > 0
        except Exception as e:
            print(f"数据验证失败: {e}")
            return False
    
    def run(self):
        """运行数据生成和插入流程"""
        try:
            # 连接数据库
            if not self.connect_db():
                return False
            
            # 创建表
            if not self.create_tables():
                return False
            
            total_alerts_created = 0
            
            # 为每条船舶生成数据
            for vessel_index in range(self.vessels_count):
                print(f"\n=== 生成第 {vessel_index + 1}/{self.vessels_count} 条船舶数据 ===")
                
                # 生成船舶数据
                vessel_data = self.generate_vessel_data(vessel_index)
                print(f"生成船舶数据: {vessel_data}")
                
                # 插入船舶数据
                if not self.insert_vessel_data(vessel_data):
                    print(f"船舶 {vessel_index + 1} 数据插入失败，跳过")
                    continue
                
                # 生成并插入轨迹数据
                position_data_list = self.generate_trajectory_points(vessel_data['mmsi'], self.points_per_vessel)
                print(f"生成{len(position_data_list)}个轨迹点")
                
                vessel_alerts = 0
                for i, position_data in enumerate(position_data_list):
                    if self.insert_position_data(position_data):
                        # 尝试生成报警
                        alert_data = self.generate_alert(position_data)
                        if alert_data and self.insert_alert_data(alert_data):
                            vessel_alerts += 1
                
                    # 每插入20个点显示进度
                    if (i + 1) % 20 == 0 or i == len(position_data_list) - 1:
                        print(f"已插入 {i + 1}/{len(position_data_list)} 个轨迹点")
                
                total_alerts_created += vessel_alerts
                print(f"船舶 {vessel_index + 1} 创建了 {vessel_alerts} 个报警记录")
            
            # 提交所有事务
            self.db.commit()
            
            # 验证数据
            if self.verify_data(self.vessels_count):
                print(f"\n✅ 数据生成和插入成功完成！")
                print(f"共创建 {total_alerts_created} 个报警记录")
                return True
            else:
                print("\n❌ 数据验证失败")
                return False
                
        except Exception as e:
            print(f"运行过程中发生错误: {e}")
            if self.db:
                self.db.rollback()
            return False
        finally:
            # 断开数据库连接
            self.disconnect_db()

if __name__ == "__main__":
    print("=== 大连海域船舶数据生成器 ===")
    print(f"每运行一次将生成{VesselDataGenerator().vessels_count}条船舶数据，每条船舶{VesselDataGenerator().points_per_vessel}个数据点")
    print("生成大连海域的船舶轨迹，包含合理的运动逻辑...")
    
    generator = VesselDataGenerator()
    success = generator.run()
    
    if success:
        print("\n可以通过以下方式查看数据:")
        print("1. 船舶基本信息: SELECT * FROM vessels;")
        print("2. 船舶位置数据: SELECT * FROM vessel_positions ORDER BY mmsi, timestamp;")
        print("3. 报警数据: SELECT * FROM alerts;")
    else:
        print("\n数据生成失败，请检查错误信息")