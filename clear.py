import pymysql

# MySQL数据库配置
DB_CONFIG = {
    'host': 'localhost',
    'user': 'root',
    'password': '004399',
    'db': 'myl80',
    'charset': 'utf8mb4',
    'cursorclass': pymysql.cursors.DictCursor
}

class DatabaseClearer:
    def __init__(self):
        self.db = None
        self.cursor = None
        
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
    
    def clear_all_tables(self):
        """清空所有表的数据"""
        try:
            # 要清空的表列表
            tables = ['vessel_positions', 'alerts', 'vessels']
            
            for table in tables:
                # 使用TRUNCATE语句清空表，这比DELETE更高效
                # 注意表的顺序，先清空外键依赖的表
                sql = f"TRUNCATE TABLE {table}"
                self.cursor.execute(sql)
                print(f"成功清空表 {table}")
            
            self.db.commit()
            print("所有表数据已成功清空")
            return True
        except Exception as e:
            print(f"清空表数据失败: {e}")
            self.db.rollback()
            return False

if __name__ == "__main__":
    clearer = DatabaseClearer()
    if clearer.connect_db():
        clearer.clear_all_tables()
        clearer.disconnect_db()