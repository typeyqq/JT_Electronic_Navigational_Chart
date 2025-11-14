@echo off
echo ========================================
echo 船舶路径规划API服务器
echo ========================================
echo.
echo 正在启动服务器...
echo 监听端口: 5100
echo TileServer: http://192.168.248.200:8080/data/
echo.
echo 按 Ctrl+C 停止服务器
echo ========================================
echo.

python route_planner_api.py

pause

