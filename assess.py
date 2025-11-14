import pymysql
from prettytable import PrettyTable

# MySQL数据库配置
DB_CONFIG = {
    'host': 'localhost',
    'user': 'root',
    'password': '004399',
    'db': 'myl80',
    'charset': 'utf8mb4',
    'cursorclass': pymysql.cursors.DictCursor
}

class DatabaseValidator:
    def __init__(self):
        self.db = None
        self.cursor = None
        
    def connect_db(self):
        """连接到MySQL数据库"""
        try:
            self.db = pymysql.connect(**DB_CONFIG)
            self.cursor = self.db.cursor()
            print("✅ 成功连接到MySQL数据库")
            return True
        except Exception as e:
            print(f"❌ 数据库连接失败: {e}")
            return False
    
    def disconnect_db(self):
        """关闭数据库连接"""
        if self.cursor:
            self.cursor.close()
        if self.db:
            self.db.close()
        print("数据库连接已关闭")
    
    def check_tables_exist(self):
        """检查所需的三个表是否存在"""
        try:
            tables_to_check = ['vessels', 'vessel_positions', 'alerts']
            existing_tables = []
            
            # 查询数据库中所有表名（使用更通用的方式）
            self.cursor.execute("SHOW TABLES")
            db_tables = []
            for table in self.cursor.fetchall():
                # 获取字典中唯一的值（表名）
                for value in table.values():
                    db_tables.append(value)
                    break
            
            print("\n=== 表存在性检查 ===")
            for table in tables_to_check:
                if table in db_tables:
                    print(f"✅ 表 '{table}' 存在")
                    existing_tables.append(table)
                else:
                    print(f"❌ 表 '{table}' 不存在")
            
            return existing_tables
        except Exception as e:
            print(f"❌ 检查表存在性时出错: {e}")
            return []
    
    def check_table_structure(self, table_name):
        """检查指定表的结构"""
        try:
            print(f"\n=== 表 '{table_name}' 的结构 ===")
            self.cursor.execute(f"DESCRIBE {table_name}")
            structure = self.cursor.fetchall()
            
            # 使用PrettyTable格式化输出
            table = PrettyTable(['字段名', '类型', '空值', '键', '默认值', '额外信息'])
            for field in structure:
                table.add_row([
                    field['Field'],
                    field['Type'],
                    field['Null'],
                    field['Key'],
                    field['Default'] if field['Default'] is not None else '',
                    field['Extra']
                ])
            print(table)
            return True
        except Exception as e:
            print(f"❌ 检查 '{table_name}' 表结构时出错: {e}")
            return False
    
    def check_data_records(self, table_name):
        """检查指定表中的数据记录数"""
        try:
            self.cursor.execute(f"SELECT COUNT(*) as count FROM {table_name}")
            count = self.cursor.fetchone()['count']
            print(f"表 '{table_name}' 中的记录数: {count}")
            return count
        except Exception as e:
            print(f"❌ 查询 '{table_name}' 记录数时出错: {e}")
            return 0
    
    def show_sample_data(self, table_name, limit=5):
        """显示表中的示例数据"""
        try:
            self.cursor.execute(f"SELECT * FROM {table_name} LIMIT {limit}")
            data = self.cursor.fetchall()
            
            if data:
                print(f"\n=== 表 '{table_name}' 的示例数据（前{limit}条）===")
                # 使用PrettyTable格式化输出
                if data:
                    table = PrettyTable(data[0].keys())
                    for row in data:
                        table.add_row(row.values())
                    print(table)
            else:
                print(f"表 '{table_name}' 中没有数据")
        except Exception as e:
            print(f"❌ 查询 '{table_name}' 示例数据时出错: {e}")
    
    def check_vessel1_data(self):
        """专门检查船舶1的数据完整性"""
        try:
            print("\n=== 船舶1 (MMSI=100000001) 数据完整性检查 ===")
            
            # 检查船舶基本信息
            self.cursor.execute("SELECT * FROM vessels WHERE mmsi = 100000001")
            vessel_data = self.cursor.fetchone()
            if vessel_data:
                print(f"✅ 找到船舶1的基本信息: 名称={vessel_data['vessel_name']}, 类型={vessel_data['ship_type']}")
            else:
                print("❌ 未找到船舶1的基本信息")
            
            # 检查轨迹数据
            self.cursor.execute("SELECT COUNT(*) as count FROM vessel_positions WHERE mmsi = 100000001")
            position_count = self.cursor.fetchone()['count']
            print(f"船舶1的轨迹点数: {position_count}")
            
            # 检查报警数据
            self.cursor.execute("SELECT COUNT(*) as count FROM alerts WHERE mmsi = 100000001")
            alert_count = self.cursor.fetchone()['count']
            print(f"船舶1的报警记录数: {alert_count}")
            
        except Exception as e:
            print(f"❌ 检查船舶1数据时出错: {e}")
    
    def validate_all(self):
        """执行完整的验证流程"""
        try:
            # 连接数据库
            if not self.connect_db():
                return False
            
            # 检查表存在性
            existing_tables = self.check_tables_exist()
            
            # 检查每个存在表的结构和数据
            for table in existing_tables:
                self.check_table_structure(table)
                count = self.check_data_records(table)
                if count > 0:
                    self.show_sample_data(table)
            
            # 专门检查船舶1的数据
            if 'vessels' in existing_tables:
                self.check_vessel1_data()
            
            # 生成总体报告
            self.generate_summary(existing_tables)
            
            return True
            
        except Exception as e:
            print(f"❌ 验证过程中发生错误: {e}")
            return False
        finally:
            # 断开数据库连接
            self.disconnect_db()
    
    def generate_summary(self, existing_tables):
        """生成验证总结报告"""
        print("\n" + "="*60)
        print("                数据库验证总结报告                ")
        print("="*60)
        
        # 检查是否所有表都存在
        all_tables_exist = len(existing_tables) == 3
        print(f"表创建状态: {'✅ 所有表已创建' if all_tables_exist else '❌ 缺少部分表'}")
        
        # 检查数据完整性
        total_records = 0
        try:
            for table in ['vessels', 'vessel_positions', 'alerts']:
                if table in existing_tables:
                    self.cursor.execute(f"SELECT COUNT(*) as count FROM {table}")
                    count = self.cursor.fetchone()['count']
                    total_records += count
        except Exception:
            pass
        
        print(f"数据存储状态: 共 {total_records} 条记录")
        
        # 检查船舶1的数据完整性
        try:
            self.cursor.execute("SELECT COUNT(*) as count FROM vessels WHERE mmsi = 100000001")
            vessel_exists = self.cursor.fetchone()['count'] > 0
            
            if vessel_exists:
                self.cursor.execute("SELECT COUNT(*) as count FROM vessel_positions WHERE mmsi = 100000001")
                has_positions = self.cursor.fetchone()['count'] > 0
                print(f"船舶1数据完整性: {'✅ 完整' if has_positions else '⚠️  缺少轨迹数据'}")
            else:
                print("船舶1数据完整性: ❌ 不存在")
        except Exception:
            print("船舶1数据完整性: ⚠️  无法验证")
        
        print("="*60)

if __name__ == "__main__":
    print("=== 船舶数据库验证工具 ===")
    print("此工具将验证三个表的创建和数据存储情况\n")
    
    validator = DatabaseValidator()
    success = validator.validate_all()
    
    if success:
        print("\n验证完成！可以通过以下SQL语句进一步查询数据:")
        print("1. 查看所有船舶: SELECT * FROM vessels;")
        print("2. 查看船舶轨迹: SELECT * FROM vessel_positions WHERE mmsi = 100000001 ORDER BY timestamp;")
        print("3. 查看所有报警: SELECT * FROM alerts;")
    else:
        print("\n验证过程中遇到问题，请检查数据库配置和表结构")