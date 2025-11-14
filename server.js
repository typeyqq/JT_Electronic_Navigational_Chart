//node server.js
const express = require('express');
const cors = require('cors');
const http = require('http');
const { pool, testConnection } = require('./db');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// 中间件
app.use(cors());
app.use(express.json());

// 添加Ollama API代理路由
// 代理到Ollama的chat API
app.post('/api/ollama/chat', async (req, res) => {
  try {
    const options = {
      hostname: 'localhost',
      port: 11434,
      path: '/api/chat',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      }
    };

    const proxyReq = http.request(options, (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res);
    });

    proxyReq.on('error', (e) => {
      console.error('Ollama代理请求错误:', e);
      res.status(500).json({ error: 'Ollama服务连接失败', details: e.message });
    });

    proxyReq.write(JSON.stringify(req.body));
    proxyReq.end();
  } catch (error) {
    console.error('Ollama代理处理失败:', error);
    res.status(500).json({ error: '代理处理失败', details: error.message });
  }
});

// 代理到Ollama的tags API
app.get('/api/ollama/tags', async (req, res) => {
  try {
    const options = {
      hostname: 'localhost',
      port: 11434,
      path: '/api/tags',
      method: 'GET',
    };

    const proxyReq = http.request(options, (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res);
    });

    proxyReq.on('error', (e) => {
      console.error('Ollama代理请求错误:', e);
      res.status(500).json({ error: 'Ollama服务连接失败', details: e.message });
    });

    proxyReq.end();
  } catch (error) {
    console.error('Ollama代理处理失败:', error);
    res.status(500).json({ error: '代理处理失败', details: error.message });
  }
});

// 格式化时间戳函数
function formatTimestamp(date) {
  if (!date) return null;
  return new Date(date).toISOString();
}

// API接口定义

// 获取所有船舶信息
app.get('/api/vessels', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM vessels');
    res.json(rows.map(row => ({
      ...row,
      created_at: formatTimestamp(row.created_at)
    })));
  } catch (error) {
    console.error('查询船舶信息失败:', error);
    res.status(500).json({ error: '查询船舶信息失败', details: error.message });
  }
});

// 根据MMSI获取船舶信息
app.get('/api/vessels/:mmsi', async (req, res) => {
  const { mmsi } = req.params;
  try {
    const [rows] = await pool.query('SELECT * FROM vessels WHERE mmsi = ?', [mmsi]);
    if (rows.length === 0) {
      return res.status(404).json({ error: '未找到该船舶' });
    }
    const vessel = rows[0];
    vessel.created_at = formatTimestamp(vessel.created_at);
    res.json(vessel);
  } catch (error) {
    console.error('查询船舶信息失败:', error);
    res.status(500).json({ error: '查询船舶信息失败', details: error.message });
  }
});

// 获取船舶位置信息
app.get('/api/vessel_positions', async (req, res) => {
  const { mmsi, limit = 100, order = 'DESC' } = req.query;
  
  try {
    let query = 'SELECT * FROM vessel_positions';
    const params = [];
    
    if (mmsi) {
      query += ' WHERE mmsi = ?';
      params.push(mmsi);
    }
    
    query += ` ORDER BY timestamp ${order === 'DESC' ? 'DESC' : 'ASC'} LIMIT ?`;
    params.push(Number(limit) || 100);
    
    const [rows] = await pool.query(query, params);
    res.json(rows.map(row => ({
      ...row,
      timestamp: formatTimestamp(row.timestamp),
      created_at: formatTimestamp(row.created_at)
    })));
  } catch (error) {
    console.error('查询船舶位置信息失败:', error);
    res.status(500).json({ error: '查询船舶位置信息失败', details: error.message });
  }
});

// 获取报警记录
app.get('/api/alerts', async (req, res) => {
  const { mmsi, limit = 100, acknowledged = null } = req.query;
  
  try {
    let query = 'SELECT * FROM alerts';
    const params = [];
    
    if (mmsi || acknowledged !== null) {
      query += ' WHERE';
      const conditions = [];
      
      if (mmsi) {
        conditions.push('mmsi = ?');
        params.push(mmsi);
      }
      
      if (acknowledged !== null) {
        conditions.push('is_acknowledged = ?');
        params.push(acknowledged === 'true' || acknowledged === true);
      }
      
      query += ' ' + conditions.join(' AND');
    }
    
    query += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(Number(limit) || 100);
    
    const [rows] = await pool.query(query, params);
    res.json(rows.map(row => ({
      ...row,
      timestamp: formatTimestamp(row.timestamp),
      created_at: formatTimestamp(row.created_at)
    })));
  } catch (error) {
    console.error('查询报警记录失败:', error);
    res.status(500).json({ error: '查询报警记录失败', details: error.message });
  }
});

// 整合数据接口 - 获取单个船舶的完整信息
app.get('/api/vessel_complete/:mmsi', async (req, res) => {
  const { mmsi } = req.params;
  
  try {
    // 开始事务
    const connection = await pool.getConnection();
    
    try {
      // 获取船舶基本信息
      const [vesselRows] = await connection.query('SELECT * FROM vessels WHERE mmsi = ?', [mmsi]);
      if (vesselRows.length === 0) {
        connection.release();
        return res.status(404).json({ error: '未找到该船舶' });
      }
      
      const vessel = vesselRows[0];
      vessel.created_at = formatTimestamp(vessel.created_at);
            const [positionRows] = await connection.query(
        'SELECT * FROM vessel_positions WHERE mmsi = ? ORDER BY timestamp DESC LIMIT 100', 
        [mmsi]
      );
      
      // 获取报警记录（最近50条）
      const [alertRows] = await connection.query(
        'SELECT * FROM alerts WHERE mmsi = ? ORDER BY timestamp DESC LIMIT 50', 
        [mmsi]
      );
      
      // 构建完整响应
      const completeData = {
        vessel,
        positions: positionRows.map(row => ({
          ...row,
          timestamp: formatTimestamp(row.timestamp),
          created_at: formatTimestamp(row.created_at)
        })),
        alerts: alertRows.map(row => ({
          ...row,
          timestamp: formatTimestamp(row.timestamp),
          created_at: formatTimestamp(row.created_at)
        }))
      };
      
      connection.release();
      res.json(completeData);
    } catch (error) {
      connection.release();
      throw error;
    }
  } catch (error) {
    console.error('查询船舶完整信息失败:', error);
    res.status(500).json({ error: '查询船舶完整信息失败', details: error.message });
  }
});

// 健康检查接口
app.get('/api/health', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      database: 'disconnected',
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// 启动服务器
async function startServer() {
  // 测试数据库连接
  const isConnected = await testConnection();
  
  if (!isConnected) {
    console.warn('数据库连接失败，但服务器仍将启动，稍后可能需要手动重试');
  }
  
  // 启动HTTP服务器
  app.listen(PORT, () => {
    console.log(`服务器运行在 http://localhost:${PORT}`);
    console.log(`API接口列表:`);
    console.log(`- 健康检查: /api/health`);
    console.log(`- 所有船舶: /api/vessels`);
    console.log(`- 单艘船舶: /api/vessels/:mmsi`);
    console.log(`- 船舶位置: /api/vessel_positions?mmsi={mmsi}&limit=100`);
    console.log(`- 报警记录: /api/alerts?mmsi={mmsi}&limit=100`);
    console.log(`- 完整信息: /api/vessel_complete/:mmsi`);
  });
}

// 启动服务器
startServer().catch(error => {
  console.error('服务器启动失败:', error);
  process.exit(1);
});