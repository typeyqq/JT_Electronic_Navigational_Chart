import pymysql
import json
from http.server import HTTPServer, BaseHTTPRequestHandler
import urllib.parse
import datetime

# 自定义JSON编码器，用于处理datetime对象
class DateTimeEncoder(json.JSONEncoder):
    def default(self, obj):
        if isinstance(obj, datetime.datetime):
            return obj.isoformat()
        return super().default(obj)

# MySQL数据库配置
DB_CONFIG = {
    'host': 'localhost',
    'user': 'root',
    'password': '004399',
    'db': 'myl80',
    'charset': 'utf8mb4',
    'cursorclass': pymysql.cursors.DictCursor
}

# 连接数据库
def connect_db():
    try:
        connection = pymysql.connect(**DB_CONFIG)
        print("数据库连接成功")
        return connection
    except Exception as e:
        print(f"数据库连接失败: {e}")
        return None

# 获取船舶列表
def get_vessels():
    connection = connect_db()
    if not connection:
        return []
    try:
        with connection.cursor() as cursor:
            sql = "SELECT * FROM vessels"
            cursor.execute(sql)
            return cursor.fetchall()
    finally:
        connection.close()

# 获取船舶轨迹数据
def get_vessel_positions(mmsi, start_time=None, end_time=None):
    connection = connect_db()
    if not connection:
        return []
    try:
        with connection.cursor() as cursor:
            sql = "SELECT * FROM vessel_positions WHERE mmsi = %s"
            params = [mmsi]
            
            if start_time and end_time:
                sql += " AND timestamp BETWEEN %s AND %s"
                params.append(start_time)
                params.append(end_time)
            
            sql += " ORDER BY timestamp ASC"
            
            cursor.execute(sql, params)
            return cursor.fetchall()
    finally:
        connection.close()

# 获取最新的船舶位置
def get_latest_vessel_positions():
    connection = connect_db()
    if not connection:
        return []
    try:
        with connection.cursor() as cursor:
            sql = """ 
                SELECT vp.* 
                FROM vessel_positions vp
                INNER JOIN (
                    SELECT mmsi, MAX(timestamp) as max_time
                    FROM vessel_positions
                    GROUP BY mmsi
                ) t ON vp.mmsi = t.mmsi AND vp.timestamp = t.max_time
            """
            cursor.execute(sql)
            return cursor.fetchall()
    finally:
        connection.close()

# 获取船舶报警数据
def get_alerts(mmsi):
    connection = connect_db()
    if not connection:
        return []
    try:
        with connection.cursor() as cursor:
            sql = "SELECT * FROM alerts WHERE mmsi = %s ORDER BY timestamp DESC"
            cursor.execute(sql, [mmsi])
            return cursor.fetchall()
    finally:
        connection.close()

# 创建数据库表（如果不存在）
def create_tables():
    connection = connect_db()
    if not connection:
        return False
    try:
        with connection.cursor() as cursor:
            # 创建船舶表
            cursor.execute('''
                CREATE TABLE IF NOT EXISTS vessels (
                    mmsi INTEGER PRIMARY KEY,           -- 船舶唯一识别码(主键)
                    vessel_name VARCHAR(100),           -- 船名
                    ship_type INTEGER,                  -- 船舶类型
                    length INTEGER,                     -- 船长(米)
                    width INTEGER,                      -- 船宽(米)
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            ''')
            
            # 创建船舶位置表
            cursor.execute('''
                CREATE TABLE IF NOT EXISTS vessel_positions (
                    id BIGINT AUTO_INCREMENT PRIMARY KEY,
                    mmsi INTEGER NOT NULL,              -- 船舶MMSI
                    timestamp TIMESTAMP NOT NULL,     -- 时间戳
                    longitude NUMERIC(9,6) NOT NULL,    -- 经度(简单数值，避免复杂地理类型)
                    latitude NUMERIC(8,6) NOT NULL,     -- 纬度
                    sog NUMERIC(4,1),                   -- 航速(节)
                    cog NUMERIC(4,1),                   -- 航向(度)
                    heading INTEGER,                    -- 船首向
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (mmsi) REFERENCES vessels(mmsi)
                )
            ''')
            
            # 创建报警记录表
            cursor.execute('''
                CREATE TABLE IF NOT EXISTS alerts (
                    id BIGINT AUTO_INCREMENT PRIMARY KEY,
                    mmsi INTEGER NOT NULL,              -- 相关船舶
                    alert_type VARCHAR(50),             -- 报警类型: collision, deviation, area
                    title VARCHAR(200),                 -- 报警标题
                    description TEXT,                   -- 详细描述
                    longitude NUMERIC(9,6),             -- 报警位置经度
                    latitude NUMERIC(8,6),              -- 报警位置纬度
                    timestamp TIMESTAMP NOT NULL,     -- 报警时间
                    is_acknowledged BOOLEAN DEFAULT FALSE, -- 是否确认
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (mmsi) REFERENCES vessels(mmsi)
                )
            ''')
            
            # 插入示例数据（如果vessels表为空）
            cursor.execute("SELECT COUNT(*) as count FROM vessels")
            result = cursor.fetchone()
            if result['count'] == 0:
                sample_vessels = [
                    (248886000, "示例船舶1", 70, 100, 15),
                    (248887000, "示例船舶2", 70, 120, 18),
                    (248888000, "示例船舶3", 70, 80, 12)
                ]
                cursor.executemany(
                    "INSERT INTO vessels (mmsi, vessel_name, ship_type, length, width) VALUES (%s, %s, %s, %s, %s)",
                    sample_vessels
                )
                
                # 插入示例轨迹数据
                now = datetime.datetime.now()
                sample_positions = []
                
                # 为每条船舶生成一些示例轨迹点
                for vessel in sample_vessels:
                    mmsi = vessel[0]
                    # 船舶1的轨迹
                    if mmsi == 248886000:
                        for i in range(50):
                            time = now - datetime.timedelta(minutes=i*5)
                            longitude = 121.89331 + (i * 0.001)
                            latitude = 38.98503 + (i * 0.0005)
                            sample_positions.append((mmsi, time, longitude, latitude, 12.5, 90.0, 90))
                    # 船舶2的轨迹
                    elif mmsi == 248887000:
                        for i in range(30):
                            time = now - datetime.timedelta(minutes=i*10)
                            longitude = 121.89331 - (i * 0.002)
                            latitude = 38.98503 + (i * 0.001)
                            sample_positions.append((mmsi, time, longitude, latitude, 15.0, 180.0, 180))
                    # 船舶3的轨迹
                    elif mmsi == 248888000:
                        for i in range(40):
                            time = now - datetime.timedelta(minutes=i*8)
                            longitude = 121.89331 + (i * 0.0015)
                            latitude = 38.98503 - (i * 0.0008)
                            sample_positions.append((mmsi, time, longitude, latitude, 10.0, 270.0, 270))
                
                cursor.executemany(
                    "INSERT INTO vessel_positions (mmsi, timestamp, longitude, latitude, sog, cog, heading) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                    sample_positions
                )
                
                # 插入示例报警数据
                sample_alerts = [
                    (248886000, "collision", "碰撞风险报警", "与其他船舶距离过近", 121.90331, 38.99503, now - datetime.timedelta(minutes=120), False),
                    (248886000, "deviation", "航线偏离报警", "偏离预设航线", 121.89531, 38.98803, now - datetime.timedelta(minutes=90), False),
                    (248887000, "area", "区域进入报警", "进入限制区域", 121.88331, 38.99203, now - datetime.timedelta(minutes=60), True)
                ]
                cursor.executemany(
                    "INSERT INTO alerts (mmsi, alert_type, title, description, longitude, latitude, timestamp, is_acknowledged) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                    sample_alerts
                )
                
            connection.commit()
            print("数据库表创建成功，并插入了示例数据")
            return True
    except Exception as e:
        print(f"创建数据库表失败: {e}")
        return False
    finally:
        connection.close()

# HTTP请求处理器
class VesselTrackerHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed_path = urllib.parse.urlparse(self.path)
        path = parsed_path.path
        query_params = urllib.parse.parse_qs(parsed_path.query)
        
        # 设置响应头
        self.send_response(200)
        self.send_header('Content-type', 'application/json')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        
        # 处理不同的API端点
        if path == '/api/vessels':
            vessels = get_vessels()
            self.wfile.write(json.dumps({'vessels': vessels}).encode())
        elif path == '/api/vessel_positions':
            if 'mmsi' in query_params:
                mmsi = int(query_params['mmsi'][0])
                start_time = query_params.get('start_time', [None])[0]
                end_time = query_params.get('end_time', [None])[0]
                positions = get_vessel_positions(mmsi, start_time, end_time)
                self.wfile.write(json.dumps({'positions': positions}).encode())
            else:
                self.wfile.write(json.dumps({'error': '缺少mmsi参数'}).encode())
        elif path == '/api/latest_positions':
            latest_positions = get_latest_vessel_positions()
            self.wfile.write(json.dumps({'positions': latest_positions}).encode())
        elif path == '/api/alerts':
            if 'mmsi' in query_params:
                mmsi = int(query_params['mmsi'][0])
                alerts = get_alerts(mmsi)
                self.wfile.write(json.dumps({'alerts': alerts}, cls=DateTimeEncoder).encode())
            else:
                self.wfile.write(json.dumps({'error': '缺少mmsi参数'}, cls=DateTimeEncoder).encode())
        else:
            self.wfile.write(json.dumps({'error': '无效的API端点'}, cls=DateTimeEncoder).encode())

# 启动服务器
def run_server(port=8081):
    # 创建数据库表并插入示例数据
    create_tables()
    
    server_address = ('', port)
    httpd = HTTPServer(server_address, VesselTrackerHandler)
    print(f"船舶轨迹服务器启动在端口 {port}...")
    httpd.serve_forever()

if __name__ == '__main__':
    run_server()