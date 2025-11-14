from flask import Flask, jsonify
from flask_cors import CORS
import json

app = Flask(__name__)
CORS(app)

@app.route('/get_route')
def get_route():
    with open('route_config.json', 'r', encoding='utf-8') as f:
        data = json.load(f)
    return jsonify(data)

if __name__ == '__main__':
    print("服务器启动: http://localhost:5300")
    print("数据接口: http://localhost:5300/get_route")
    app.run(port=5300, debug=False)

