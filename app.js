const allLayers = {};

const SHOW_LNDARE = true; // 设置为true可以再次开启显示LNDARE图层
const SHOW_TILE_IDS = false; // 设置为true可以开启显示瓦片序号功能
const USE_BASE_MAP = false; // 设置为true可以开启显示底图，false则不显示底图
const SHOW_DEPCNT_LABELS = true; // 设置为true显示等深线深度标注，false仅显示线条
const USE_MULTI_SCALES = true; // 设置为true使用多重比例尺；false仅使用1210011比例尺（新底图）
const ENABLE_INTEGER_ZOOM_JUMP = true; // 设置为true启用缩放整数跳变（放大向上取整、缩小向下取整）
const ZOOM_JUMP_ANIMATION_MS = 220; // 整数跳变动画时长（毫秒）
const ENABLE_POINT_HIDING_BY_POLYGON = true; // 设置为true启用点被高精度面覆盖时的智能隐藏功能
const DEBUG_POINT_HIDING = false; // 设置为true开启点隐藏逻辑的调试日志
const INCLUDE_OTHER_SCALES_IN_SPECIAL_LAYERS = false; // 设置为true将其他比例尺(8000/12000/15000等)纳入特殊图层计算；false只处理1210011比例尺

// 特殊隐藏规则：某些点类型在特定面上应该被隐藏
// 格式：{ 点图层类型: [应该隐藏在其上的面图层类型列表] }
// 
// 📝 如何添加新规则：
// 1. 在下方对象中添加一行：'点图层名称': ['面图层名称1', '面图层名称2', ...]
// 2. 点图层名称示例：'lights_merged', 'bcncar_merged' 等
// 3. 面图层名称示例：'lndare_merged'(陆地), 'depare_merged'(水深区) 等
// 4. 支持多个面：'某点_merged': ['lndare_merged', 'depare_merged']
// 5. 规则会自动应用到所有比例尺（8000/12000/15000/22000/45000/1210011）
//
const POINT_HIDE_ON_POLYGON_RULES = {
    // === 航标类点 - 在陆地上隐藏 ===
    'lights_merged': ['lndare_merged'],           // 灯标在陆地上隐藏
    'bcncar_merged': ['lndare_merged'],           // 方位标在陆地上隐藏
    'bcnisd_merged': ['lndare_merged'],           // 孤立危险标在陆地上隐藏
    'bcnlat_merged': ['lndare_merged'],           // 侧标在陆地上隐藏
    'bcnspp_merged': ['lndare_merged'],           // 特殊用途标在陆地上隐藏
    
    // === 浮标类点 - 在陆地上隐藏 ===
    'boyisd_merged': ['lndare_merged'],           // 孤立危险浮标在陆地上隐藏
    'boylat_merged': ['lndare_merged'],           // 侧面浮标在陆地上隐藏
    'boysaw_merged': ['lndare_merged'],           // 安全水域浮标在陆地上隐藏
    'boyspp_merged': ['lndare_merged'],           // 特殊用途浮标在陆地上隐藏
    
    // === 其他可选规则（取消注释以启用）===
    // 'litves_merged': ['lndare_merged'],        // 灯船在陆地上隐藏
    // 'topmar_merged': ['lndare_merged'],        // 顶标在陆地上隐藏
    // 'uwtroc_merged': ['lndare_merged'],        // 水下岩石在陆地上隐藏（矛盾，不应启用）
    
    // === 多面规则示例 ===
    // '某图层_merged': ['lndare_merged', 'depare_merged'],  // 在陆地和水深区都隐藏
};

const API_BASE_URL = 'http://localhost:3000/api';

const SHIP_TYPE_COLORS = {
    1: '#FF5733',  // 杂货船 - 红色
    3: '#33FF57',  // 拖船 - 绿色
    5: '#3357FF',  // 客船 - 蓝色
    7: '#F3FF33',  // 渔船 - 黄色
    9: '#FF33F3',  // 其他类型 - 紫色
    60: '#3357FF', // 客船 - 蓝色
    70: '#F3FF33', // 渔船 - 黄色
    80: '#FF5733', // 货船 - 红色
    90: '#FF33F3', // 其他 - 紫色
    default: '#FF33F3'  // 默认 - 紫色
};

const SHIP_TYPE_NAMES = {
    60: '客船',
    70: '渔船',
    80: '货船',
    90: '其他',
    default: '未知'
};

let currentVesselsData = [];

// ==================== ArrowLayer 专用系统（预计算中心点与箭头） ====================
// 目标：为每个面要素生成唯一的箭头点，解耦于面样式，仅在专用点图层渲染

// 开关与默认配置
const ARROW_SYSTEM_ENABLED = true; // 主开关
const ARROW_LAYER_ID = 'arrow_layer';
const ARROW_DEFAULT_ICON = 'legend_out/tse_/tsslpt.png';

// 可扩展：后续可在此加入更多需要箭头的来源图层
const ARROW_SOURCE_LAYERS = [
    {
        srcLayerId: 'tsslpt_merged',
        style: 'legend_out/tse_/tsslpt.png',
        defaultFlip: false,
        // heading 字段优先级（依次尝试）
        headingFields: ['BEARING_RENDER_DEG', 'bearing_render_deg', 'bearing', 'heading', 'heading_hint', 'ORIENT', 'orient'],
        // 唯一ID字段优先级（依次尝试）
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    }
];

// 内部存储：去重与增量更新（key = `${srcLayerId}|${srcId}`）
const arrowIndex = new Map();
let arrowVectorSource = null; 
let arrowVectorLayer = null;

// 工具函数：规范化角度到 0-360
function normalizeHeadingDeg(deg) {
    if (deg === null || deg === undefined || !Number.isFinite(Number(deg))) return null;
    let d = Number(deg) % 360;
    if (d < 0) d += 360;
    return d;
}

// 工具函数：按优先级尝试获取属性
function tryGetProp(obj, keys) {
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (obj && Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== null && obj[k] !== undefined && obj[k] !== '') {
            return obj[k];
        }
    }
    return undefined;
}

// 计算稳定中心点：优先使用 OpenLayers 的 getInteriorPoint（类似 pole of inaccessibility）
// 回退：多面取最大面积子面；最后退化为质心
function computeStableInteriorPoint3857(geometry) {
    try {
        const type = geometry.getType();
        if (type === 'Polygon') {
            // 优先使用内部点（pole of inaccessibility）
            const p = geometry.getInteriorPoint();
            return p ? p.getCoordinates() : ol.extent.getCenter(geometry.getExtent());
        }
        if (type === 'MultiPolygon') {
            // 对于多面，选择最大面积的子面
            let maxArea = -1, best = null;
            const polys = geometry.getPolygons();
            for (let i = 0; i < polys.length; i++) {
                const area = polys[i].getArea();
                if (area > maxArea) { 
                    maxArea = area; 
                    best = polys[i]; 
                }
            }
            if (best) {
                const p = best.getInteriorPoint();
                return p ? p.getCoordinates() : ol.extent.getCenter(best.getExtent());
            }
        }
    } catch (e) {
        console.warn('计算内部点失败:', e);
    }
    // 最后回退到质心
    try { 
        return ol.extent.getCenter(geometry.getExtent()); 
    } catch (e) {
        console.error('计算质心失败:', e);
    }
    return null;
}

// 估算面主方向（度，0-360，正北为0，顺时针增加）
// 优先使用属性中的 heading 字段；否则用最长边方向推断
function computeHeadingDegFromGeometryOrProps(geometry, props, headingFields) {
    const hint = tryGetProp(props, headingFields);
    if (hint !== undefined) {
        // 特殊处理 ORIENT: S-57 约定 0=正北，顺时针
        // 但渲染时需要转换（取决于原始数据的约定）
        if ((props.ORIENT !== undefined || props.orient !== undefined) && 
            !props.BEARING_RENDER_DEG && !props.bearing_render_deg && !props.bearing) {
            const orient = Number(props.ORIENT ?? props.orient);
            // ORIENT 通常需要转换：360 - orient
            return normalizeHeadingDeg(360 - orient);
        }
        return normalizeHeadingDeg(Number(hint));
    }

    // 如果没有属性提示，则从几何推断
    try {
        const type = geometry.getType();
        const polygons = type === 'Polygon' ? [geometry.getCoordinates()] : (type === 'MultiPolygon' ? geometry.getCoordinates() : []);
        if (!polygons.length) return null;
        const ring = polygons[0][0];
        if (!ring || ring.length < 2) return null;
        
        // 找最长边
        let longestLen = -1, bestDx = 0, bestDy = 0;
        for (let i = 0; i < ring.length - 1; i++) {
            const dx = ring[i + 1][0] - ring[i][0];
            const dy = ring[i + 1][1] - ring[i][1];
            const len = Math.hypot(dx, dy);
            if (len > longestLen) { 
                longestLen = len; 
                bestDx = dx; 
                bestDy = dy; 
            }
        }
        
        if (longestLen > 0) {
            // 转为地理学方向：x东正，y北正
            // atan2 返回弧度，x轴为0，逆时针为正
            // 转换到正北为0，顺时针增加 => heading = (90 - angleDeg) 或 (450 - angleDeg) % 360
            const angleRad = Math.atan2(bestDy, bestDx); // 相对东向
            const angleDeg = angleRad * 180 / Math.PI;   // 东为0度，逆时针
            const heading = (90 - angleDeg + 360) % 360;  // 转换到正北为0，顺时针
            return normalizeHeadingDeg(heading);
        }
    } catch (e) {
        console.warn('从几何推断方向失败:', e);
    }
    return null;
}

// 获取稳定的源 ID
function getStableSourceId(props, idFields, fallbackLonLat) {
    const v = tryGetProp(props, idFields);
    if (v !== undefined) return String(v);
    
    // 如果没有 ID，使用坐标作为退化键
    if (fallbackLonLat) {
        const lon = Number(fallbackLonLat[0]).toFixed(6);
        const lat = Number(fallbackLonLat[1]).toFixed(6);
        return `geo_${lon}_${lat}`;
    }
    return undefined;
}

// 创建或获取箭头图层
function createOrGetArrowLayer() {
    if (arrowVectorLayer && arrowVectorSource) return arrowVectorLayer;
    
    arrowVectorSource = new ol.source.Vector({ features: [] });
    arrowVectorLayer = new ol.layer.Vector({
        source: arrowVectorSource,
        style: function(feature, resolution) {
            // 🔥 zoom级别过滤：只在zoom >= 13时显示
            const view = map ? map.getView() : null;
            if (!view) return null;
            const currentZoom = Math.round(view.getZoom());
            if (currentZoom < 10) return null; // zoom < 12 不显示
            
            const rotDeg = feature.get('heading');
            const flip = !!feature.get('flip');
            const stylePath = feature.get('style') || ARROW_DEFAULT_ICON;
            const scale = resolution < 50 ? 0.5 : (resolution < 200 ? 0.4 : 0.3);
            
            return new ol.style.Style({
                image: new ol.style.Icon({
                    src: stylePath,
                    // 旋转：heading 为地理学角度（正北0，顺时针），OL rotation 为负值顺时针
                    rotation: rotDeg == null ? 0 : -Number(rotDeg) * Math.PI / 180,
                    anchor: [0.5, 0.5],
                    anchorXUnits: 'fraction',
                    anchorYUnits: 'fraction',
                    scale: flip ? [-scale, scale] : scale
                }),
                zIndex: 60000
            });
        },
        visible: true,
        zIndex: 60000,
        declutter: true // 防止箭头重叠
    });
    
    arrowVectorLayer.set('id', ARROW_LAYER_ID);
    arrowVectorLayer.set('layerName', '箭头图标层');
    return arrowVectorLayer;
}

// 从面要素生成或更新箭头点（幂等操作）
function upsertArrowFromPolygonFeature(srcLayerId, feature, scale) {
    if (!ARROW_SYSTEM_ENABLED) return;
    
    // 如果开关关闭，只处理1210011比例尺
    if (!INCLUDE_OTHER_SCALES_IN_SPECIAL_LAYERS && scale !== '1210011') return;
    
    try {
        const geometry = feature.getGeometry();
        if (!geometry) return;
        const type = geometry.getType();
        if (type !== 'Polygon' && type !== 'MultiPolygon') return;

        const props = feature.getProperties ? (feature.getProperties() || {}) : {};
        const layerCfg = ARROW_SOURCE_LAYERS.find(c => c.srcLayerId === srcLayerId) || ARROW_SOURCE_LAYERS[0];

        // 计算稳定中心点
        const center3857 = computeStableInteriorPoint3857(geometry);
        if (!center3857) return;
        
        const lonlat = ol.proj.toLonLat(center3857);
        const heading = computeHeadingDegFromGeometryOrProps(geometry, props, layerCfg.headingFields);
        const srcId = getStableSourceId(props, layerCfg.idFields, lonlat);
        if (!srcId) return;

        // ✅ 唯一键包含比例尺，避免不同比例尺的相同面互相覆盖
        const key = `${srcLayerId}|${scale}|${srcId}`;
        const version = tryGetProp(props, ['version', 'etag', 'updated_at', 'source_ts']) || null;

        // 幂等：版本一致则跳过
        const existing = arrowIndex.get(key);
        if (existing && existing.version === version) return;

        // 组装箭头属性（✅ 添加 scale 字段）
        const arrowProps = {
            id: `arrow_${srcLayerId}_${scale}_${srcId}`,
            src_layer: srcLayerId,
            src_id: srcId,
            scale: scale,  // ✅ 记录来自哪个比例尺
            lon: lonlat[0],
            lat: lonlat[1],
            heading: heading,
            flip: !!layerCfg.defaultFlip,
            style: layerCfg.style || ARROW_DEFAULT_ICON,
            owner: tryGetProp(props, ['owner', 'OWNER', 'tss_name', 'name', 'NAME', 'OBJNAM', 'objnam']),
            source_ts: tryGetProp(props, ['updated_at', 'source_ts']) || null,
            gen_ts: new Date().toISOString(),
            version: version,
            meta: {}
        };

        const arrowFeature = new ol.Feature({
            geometry: new ol.geom.Point(center3857),
            ...arrowProps
        });

        if (!arrowVectorSource) createOrGetArrowLayer();

        // 如果已存在，先移除旧的
        if (existing && existing.feature) {
            arrowVectorSource.removeFeature(existing.feature);
        }
        
        arrowVectorSource.addFeature(arrowFeature);
        arrowIndex.set(key, { feature: arrowFeature, version: version });
        
        // 调试日志（采样 5%）
        if (Math.random() < 0.05) {
            console.log(`✅ 箭头生成: ${key}, heading=${heading}°, center=[${lonlat[0].toFixed(4)}, ${lonlat[1].toFixed(4)}]`);
        }
    } catch (e) {
        // 静默失败，避免打断渲染
        console.warn('箭头生成失败:', e);
    }
}

// 删除箭头点
function removeArrowBySourceId(srcLayerId, scale, srcId) {
    const key = `${srcLayerId}|${scale}|${srcId}`;
    const rec = arrowIndex.get(key);
    if (!rec) return;
    
    try { 
        if (rec.feature && arrowVectorSource) {
            arrowVectorSource.removeFeature(rec.feature); 
        }
    } catch (e) {
        console.warn('移除箭头失败:', e);
    }
    arrowIndex.delete(key);
}

// 批量生成箭头（用于初始化）
function batchGenerateArrows(srcLayerId, features, scale) {
    if (!ARROW_SYSTEM_ENABLED || !features || !features.length) return;
    
    // 如果开关关闭，只处理1210011比例尺
    if (!INCLUDE_OTHER_SCALES_IN_SPECIAL_LAYERS && scale !== '1210011') {
        //console.log(`⏭️ 跳过箭头生成: ${srcLayerId} (比例尺:${scale}) - 开关已关闭，仅处理1210011`);
        return;
    }
    
    //console.log(`🔄 开始批量生成箭头: ${srcLayerId} (比例尺:${scale}), 共 ${features.length} 个要素`);
    let successCount = 0;
    
    for (let i = 0; i < features.length; i++) {
        try {
            upsertArrowFromPolygonFeature(srcLayerId, features[i], scale);
            successCount++;
        } catch (e) {
            // 继续处理其他要素
        }
    }
    
    //console.log(`✅ 箭头生成完成: ${srcLayerId} (比例尺:${scale}), 成功 ${successCount}/${features.length}`);
}

// ==================== ArrowLayer 系统结束 ====================

// ==================== AreaGridFillLayer 专用系统（面内网格符号阵列） ====================
// 目标：为特定面要素（渔区等）在内部生成整齐对齐的图标阵列（行×列）
// 
// 核心原则（强制）：
// 1. 点位基于世界坐标（EPSG:3857 米制）生成，永远只生成一次
// 2. 固定间距（米），不随zoom变化重排、不抖动、不漂移
// 3. 锚点稳定：origin = hash(src_id)，不依赖BBOX
// 4. padding精确：edgeMargin + sqrt(dx² + dy²)/2 防止边缘漏点
// 5. 缓存key = srcLayer|srcId|scale（不包含zoom）
// 6. 渲染时关闭碰撞（declutter: false），只调整icon-size
//
// 验收标准：
// ✅ 放大/缩小/拖动地图，符号位置绝对不变
// ✅ 面边缘整齐贴合无漏点
// ✅ 所有符号方向一致（对齐面主轴）
// ✅ 多次重新进入地图，点阵完全一致
// ✅ 切片边界处不掉点

// 开关与默认配置
const GRID_FILL_SYSTEM_ENABLED = true; // 主开关
const GRID_FILL_LAYER_ID = 'area_grid_fill_layer';

// 源图层配置（可扩展支持多种区域类型）
const GRID_FILL_SOURCE_LAYERS = [
    // 🐟 渔区已迁移至 SymbolLayer（中心点符号图标层）
    // 旧的网格填充代码已禁用但保留供参考：
    // {
    //     srcLayerId: 'obstrn_merged',        // 障碍物图层
    //     categoryField: 'CATOBS',            // 类别字段
    //     categoryValue: 5,                   // 5 = Fish haven (鱼礁区/渔区)
    //     symbolType: 'fishery_area',
    //     style: 'legend_out/fish/fish.png',  // 渔区符号
    //     gridType: 'hex',                    // 'square' 或 'hex'
    //     gridStepMeters: 1000,                // 网格步长（米）- 增大间距
    //     edgeMarginMeters: 60,               // 边缘留白（米）
    //     originMode: 'anchored',             // 'anchored' 或 'centroid'
    //     minAreaSqMeters: 30000,             // 最小面积阈值（平方米）
    //     iconScale: 0.5,                     // 图标缩放
    //     // 唯一ID字段优先级
    //     idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    // }
    // 后续可添加其他需要网格填充的区域类型
];

// 内部存储：缓存（key = `${srcLayerId}|${srcId}|${scale}`）
const gridFillCache = new Map();
let gridFillVectorSource = null;
let gridFillVectorLayer = null;

// 创建或获取网格填充图层
function createOrGetGridFillLayer() {
    if (gridFillVectorLayer && gridFillVectorSource) return gridFillVectorLayer;
    
    gridFillVectorSource = new ol.source.Vector({ features: [] });
    gridFillVectorLayer = new ol.layer.Vector({
        source: gridFillVectorSource,
        style: function(feature, resolution) {
            const stylePath = feature.get('style');
            const angle = feature.get('angle') || 0;
            const baseIconScale = feature.get('icon_scale') || 0.5;
            const row = feature.get('row') || 0;
            const col = feature.get('col') || 0;
            const srcId = feature.get('src_id') || '';
            
            // 获取当前zoom级别
            const currentZoom = map ? Math.round(map.getView().getZoom()) : 11;
            
            // 🎯 稳定过滤策略：不重算点位，只过滤显示子集 + 调整 icon-size
            // 
            // 设计原则：
            // 1. 点集固定在世界坐标，永不重算
            // 2. 使用整型条件 (row, col) + phase=hash(src_id)%stride
            // 3. O(1) 判定，无几何计算
            // 4. 纯函数，完全可复现
            // 5. phase 避免跨要素边界产生"锯齿线"
            // 6. stride 大时增大 icon-size（densityBoost）维持视觉覆盖
            //
            // 过滤表格（扩大变化范围）：
            // ┌──────┬────────┬──────────┬──────────────┬─────────────┐
            // │ zoom │ stride │  密度    │  条件        │ densityBoost│
            // ├──────┼────────┼──────────┼──────────────┼─────────────┤
            // │ ≤8   │   8    │  1/64    │ (r+p)%8==0   │    1.30     │
            // │  9   │   6    │  1/36    │ (r+p)%6==0   │    1.25     │
            // │  10  │   4    │  1/16    │ (r+p)%4==0   │    1.20     │
            // │  11  │   3    │  1/9     │ (r+p)%3==0   │    1.10     │
            // │  12  │   2    │  1/4     │ (r+p)%2==0   │    1.05     │
            // │  13  │   -    │  1/2     │ (r+c+p)%2==0 │    1.0      │
            // │ ≥14  │   1    │  100%    │ 全部显示     │    1.0      │
            // └──────┴────────┴──────────┴──────────────┴─────────────┘
            // 注：p = hash(src_id) % stride（相位，每个面独立）
            //
            let stride = 1;  // 采样步长（1=全显示）
            let densityBoost = 1.0;  // 密度低时的图标放大因子
            
            if (currentZoom <= 8) {
                // zoom ≤ 8: stride=8, 密度 1/64，图标放大30%
                stride = 8;
                densityBoost = 1.30;
            } else if (currentZoom === 9) {
                // zoom 9: stride=6, 密度 1/36，图标放大25%
                stride = 6;
                densityBoost = 1.25;
            } else if (currentZoom === 10) {
                // zoom 10: stride=4, 密度 1/16，图标放大20%
                stride = 4;
                densityBoost = 1.20;
            } else if (currentZoom === 11) {
                // zoom 11: stride=3, 密度 1/9，图标放大10%
                stride = 3;
                densityBoost = 1.10;
            } else if (currentZoom === 12) {
                // zoom 12: stride=2, 密度 1/4，图标放大5%
                stride = 2;
                densityBoost = 1.05;
            } else if (currentZoom === 13) {
                // zoom 13: 棋盘模式, 密度 1/2
                // 条件：(row + col + phase) % 2 == 0
                const phase = simpleHash(srcId) % 2;
                if ((row + col + phase) % 2 !== 0) {
                    return null;  // O(1) 纯函数判定
                }
                densityBoost = 1.0;
            } else if (currentZoom >= 14) {
                // zoom >= 14: 显示所有点
                stride = 1;
                densityBoost = 1.0;
            }
            
            // 整型条件过滤（纯函数，可复现，无几何计算）
            if (stride > 1 && currentZoom !== 13) {
                // phase = hash(src_id) % stride，每个面独立相位，避免跨边界锯齿
                const phase = simpleHash(srcId) % stride;
                // 条件：(row + phase) % stride == 0 && (col + phase) % stride == 0
                if ((row + phase) % stride !== 0 || (col + phase) % stride !== 0) {
                    return null;  // O(1) 判定，隐藏此点
                }
            }
            
            // 根据zoom线性插值计算基础缩放
            let zoomScale = 1.0;
            if (currentZoom <= 10) {
                zoomScale = 0.7;
            } else if (currentZoom <= 14) {
                // 线性插值 10-14: 0.7-1.0
                zoomScale = 0.7 + (currentZoom - 10) * (1.0 - 0.7) / (14 - 10);
            } else if (currentZoom <= 16) {
                // 线性插值 14-16: 1.0-1.3
                zoomScale = 1.0 + (currentZoom - 14) * (1.3 - 1.0) / (16 - 14);
            } else {
                zoomScale = 1.3;
            }
            
            // 最终缩放 = 基础缩放 × zoom缩放 × 密度补偿
            const finalScale = baseIconScale * zoomScale * densityBoost;
            
            return new ol.style.Style({
                image: new ol.style.Icon({
                    src: stylePath,
                    scale: finalScale,
                    rotation: angle * Math.PI / 180, // 转换为弧度
                    rotateWithView: false,
                    anchor: [0.5, 0.5],
                    anchorXUnits: 'fraction',
                    anchorYUnits: 'fraction'
                }),
                zIndex: 59000
            });
        },
        visible: true,
        zIndex: 59000,
        declutter: false, // 允许重叠
        updateWhileAnimating: true,
        updateWhileInteracting: true
    });
    
    gridFillVectorLayer.set('id', GRID_FILL_LAYER_ID);
    gridFillVectorLayer.set('layerName', '区域网格符号填充层');
    return gridFillVectorLayer;
}

// 获取要素的唯一ID
function getGridFillFeatureId(feature, config) {
    const props = feature.getProperties();
    for (const field of config.idFields) {
        if (props[field] != null) return String(props[field]);
    }
    return `fallback_${feature.ol_uid || Math.random().toString(36).substr(2, 9)}`;
}

// 计算多边形主轴方向（PCA，返回角度，单位：度）
function calculatePrincipalAxisDeg(polygon) {
    const coords = polygon.getCoordinates()[0]; // 外环
    if (!coords || coords.length < 3) return 0;
    
    // 计算质心
    let sumX = 0, sumY = 0;
    const n = coords.length - 1; // 去除闭合点
    for (let i = 0; i < n; i++) {
        sumX += coords[i][0];
        sumY += coords[i][1];
    }
    const centerX = sumX / n;
    const centerY = sumY / n;
    
    // 计算协方差矩阵
    let sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
        const dx = coords[i][0] - centerX;
        const dy = coords[i][1] - centerY;
        sxx += dx * dx;
        syy += dy * dy;
        sxy += dx * dy;
    }
    
    // 计算主轴角度
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const angleDeg = angle * 180 / Math.PI;
    
    return (angleDeg + 360) % 360; // 规范化到 0-360
}

// 旋转点（绕原点）
function rotatePoint(x, y, angleDeg) {
    const rad = angleDeg * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return [
        x * cos - y * sin,
        x * sin + y * cos
    ];
}

// 旋转多边形（绕质心）
function rotatePolygon(polygon, angleDeg) {
    const coords = polygon.getCoordinates()[0];
    if (!coords || coords.length < 3) return polygon;
    
    // 计算质心
    let sumX = 0, sumY = 0;
    const n = coords.length - 1;
    for (let i = 0; i < n; i++) {
        sumX += coords[i][0];
        sumY += coords[i][1];
    }
    const centerX = sumX / n;
    const centerY = sumY / n;
    
    // 旋转所有点
    const rotatedCoords = [];
    for (let i = 0; i < coords.length; i++) {
        const dx = coords[i][0] - centerX;
        const dy = coords[i][1] - centerY;
        const [rx, ry] = rotatePoint(dx, dy, angleDeg);
        rotatedCoords.push([rx + centerX, ry + centerY]);
    }
    
    return new ol.geom.Polygon([rotatedCoords]);
}

// 简单字符串哈希函数（确定性）
function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash);
}

// 稳定锚点：基于面ID的确定性原点（在bbox内部）
function getAnchoredOrigin(featureId, bbox) {
    const [minX, minY, maxX, maxY] = bbox;
    
    // 使用featureId的哈希值生成稳定的偏移量
    const hash = simpleHash(String(featureId));
    const width = maxX - minX;
    const height = maxY - minY;
    
    // 将哈希值映射到bbox内的一个稳定点（中心区域20%-80%范围内）
    const offsetX = (hash % 10000) / 10000 * 0.6 + 0.2; // 0.2-0.8
    const offsetY = ((hash >> 16) % 10000) / 10000 * 0.6 + 0.2; // 0.2-0.8
    
    return [
        minX + width * offsetX,
        minY + height * offsetY
    ];
}

// 在多边形内生成网格点阵列
// 算法流程（严格按修改意见实现）：
// 1. 内缩避免图标越界：poly_in = polygon.buffer(-edgeMargin)
// 2. 计算主轴角θ（PCA）：theta = principalAxis(poly_in)
// 3. 旋转到水平：poly_r = rotate(poly_in, -theta)
// 4. 确定稳定锚点：origin = hash(src_id) → bbox内确定性点
// 5. 计算格子步长：dx, dy（hex/square）
// 6. 扩展扫描范围：padding = edgeMargin + cellRadius
// 7. 生成网格点：整数行列index，六边形奇偶行偏移
// 8. 过滤+旋转回去：只保留在多边形内的点
function generateGridPoints(polygon, config, featureId) {
    const gridType = config.gridType || 'square';
    const stepM = config.gridStepMeters || 300;
    const edgeMargin = config.edgeMarginMeters || 50;
    
    // Step 1: 向内缩进边缘留白（避免图标越界）
    let polyIn = polygon;
    try {
        const buffered = polygon.buffer(-edgeMargin);
        if (buffered && buffered.getArea() > 0) {
            polyIn = buffered;
        }
    } catch (e) {
        console.warn('[GridFill] 缩进失败，使用原多边形:', e);
    }
    
    // Step 2: 计算主轴角度θ（PCA算法）
    const theta = calculatePrincipalAxisDeg(polyIn);
    
    // Step 3: 旋转多边形到水平方向（-θ）
    const polyRotated = rotatePolygon(polyIn, -theta);
    
    // Step 4: 确定稳定锚点（基于featureId的哈希值）
    const extent = polyRotated.getExtent();
    const [minX, minY, maxX, maxY] = extent;
    const origin = config.originMode === 'anchored' 
        ? getAnchoredOrigin(featureId, extent)  // hash(src_id) → 稳定原点
        : [(minX + maxX) / 2, (minY + maxY) / 2];
    
    // Step 5: 计算格子步长（固定米制，不随zoom变化）
    const dx = stepM;
    const dy = gridType === 'hex' ? stepM * Math.sqrt(3) / 2 : stepM;  // 六边形行间距
    
    // Step 6: 扩展扫描范围（精确padding防止边缘漏点）
    // padding = edgeMargin + cellRadius（网格对角线半径）
    const cellRadius = Math.sqrt(dx * dx + dy * dy) / 2;
    const padding = edgeMargin + cellRadius;
    const extentPadded = [
        minX - padding,
        minY - padding,
        maxX + padding,
        maxY + padding
    ];
    const [minXExt, minYExt, maxXExt, maxYExt] = extentPadded;
    
    // Step 7: 生成网格点（整数行列索引）
    const points = [];
    const startRow = Math.floor((minYExt - origin[1]) / dy);
    const endRow = Math.ceil((maxYExt - origin[1]) / dy);
    const startCol = Math.floor((minXExt - origin[0]) / dx);
    const endCol = Math.ceil((maxXExt - origin[0]) / dx);
    
    // 计算质心用于旋转回去
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    
    for (let row = startRow; row <= endRow; row++) {
        const y = origin[1] + row * dy;
        
        // 六边形奇偶行偏移（hex模式）
        const xOffset = (gridType === 'hex' && row % 2 === 1) ? dx / 2 : 0;
        
        for (let col = startCol; col <= endCol; col++) {
            const x = origin[0] + col * dx + xOffset;
            const pRotated = [x, y];
            
            // 检查点是否在旋转后的多边形内
            if (polyRotated.intersectsCoordinate(pRotated)) {
                // Step 8: 旋转回原方向（+θ）
                const dx2 = pRotated[0] - centerX;
                const dy2 = pRotated[1] - centerY;
                const [rx, ry] = rotatePoint(dx2, dy2, theta);
                const pOriginal = [rx + centerX, ry + centerY];
                
                // 双重验证：检查是否在原始多边形内（确保不越界）
                if (polyIn.intersectsCoordinate(pOriginal)) {
                    points.push({
                        coord: pOriginal,  // 世界坐标（EPSG:3857米制），不随zoom变化
                        row: row,          // 整数行索引
                        col: col           // 整数列索引
                    });
                }
            }
        }
    }
    
    return { 
        points, 
        theta, 
        stepM, 
        edgeMargin, 
        cellRadius, 
        padding,
        origin 
    };
}

// 从面要素批量生成网格符号（幂等操作）
function batchGenerateGridFill(srcLayerId, features, scale) {
    if (!GRID_FILL_SYSTEM_ENABLED) return;
    
    // 如果开关关闭，只处理1210011比例尺
    if (!INCLUDE_OTHER_SCALES_IN_SPECIAL_LAYERS && scale !== '1210011') {
        //console.log(`⏭️ 跳过网格填充生成: ${srcLayerId} (比例尺:${scale}) - 开关已关闭，仅处理1210011`);
        return;
    }
    
    const config = GRID_FILL_SOURCE_LAYERS.find(c => c.srcLayerId === srcLayerId);
    if (!config) return;
    
    let processedCount = 0;
    let newCount = 0;
    let skippedCount = 0;
    
    features.forEach(feature => {
        const props = feature.getProperties();
        const geometry = feature.getGeometry();
        
        // 检查类别是否匹配（例如 CATOBS = 5）
        if (config.categoryField && config.categoryValue !== undefined) {
            const categoryValue = props[config.categoryField];
            if (categoryValue != config.categoryValue) return;
        }
        
        // 仅处理面要素
        const geomType = geometry ? geometry.getType() : null;
        if (geomType !== 'Polygon' && geomType !== 'MultiPolygon') return;
        
        const srcId = getGridFillFeatureId(feature, config);
        const cacheKey = `${srcLayerId}|${srcId}|${scale}`;
        
        // 检查缓存（幂等性）
        if (gridFillCache.has(cacheKey)) {
            processedCount++;
            return; // 已生成，跳过
        }
        
        // 处理多边形（MultiPolygon 处理所有外环，不只是最大面）
        const allGridPoints = [];
        let totalArea = 0;
        let processedRingCount = 0;
        
        forEachExteriorRing(geometry, (ring, polygon) => {
            // 面积过滤
            const area = polygon.getArea();
            totalArea += area;
            
            if (config.minAreaSqMeters && area < config.minAreaSqMeters) {
                return; // 跳过太小的面
            }
            
            // 生成网格点
            const result = generateGridPoints(polygon, config, srcId);
            const { points, theta, stepM, edgeMargin, cellRadius, padding, origin } = result;
            
            if (points.length === 0) {
                console.warn(`[GridFill] ${srcLayerId} 面 ${srcId} 外环#${processedRingCount}: 无法生成网格点（面积=${(area/1000000).toFixed(2)}km²）`);
                return;
            }
            
            // 收集所有点（保留完整元数据）
            points.forEach(point => {
                allGridPoints.push({ 
                    ...point, 
                    theta, 
                    stepM, 
                    edgeMargin, 
                    cellRadius, 
                    padding, 
                    origin,
                    area
                });
            });
            
            processedRingCount++;
        });
        
        if (allGridPoints.length === 0) {
            skippedCount++;
            console.warn(`[GridFill] ${srcLayerId} 面 ${srcId}: 无法生成网格点（总面积=${(totalArea/1000000).toFixed(2)}km²）`);
            return;
        }
        
        // 为每个网格点创建要素
        const featureIds = [];
        allGridPoints.forEach(({ coord, row, col, theta, stepM, edgeMargin, cellRadius, padding, origin, area }, idx) => {
            const pointFeatureId = `gridSym_${srcLayerId}_${srcId}_${idx}`;
            const pointFeature = new ol.Feature({
                geometry: new ol.geom.Point(coord),
                // 核心元数据
                id: pointFeatureId,
                src_layer: srcLayerId,
                src_id: srcId,
                style: config.style,
                symbolType: config.symbolType,
                owner: props.OBJNAM || props.objnam || 'unknown',
                from_scale: scale,
                angle: theta,
                icon_scale: config.iconScale || 0.5,
                // 网格信息
                grid_type: config.gridType,
                grid_step_m: stepM,
                edge_margin_m: edgeMargin,
                cell_radius_m: cellRadius,
                padding_m: padding,
                origin_x: origin[0],
                origin_y: origin[1],
                origin_mode: config.originMode,
                row: row !== undefined ? row : -1,
                col: col !== undefined ? col : -1,
                // 调试信息
                area_sqm: Math.round(area),
                gen_ts: Date.now(),
                version: '1.0'
            });
            
            pointFeature.setId(pointFeatureId);
            gridFillVectorSource.addFeature(pointFeature);
            featureIds.push(pointFeatureId);
        });
        
        // 标记为已缓存
        gridFillCache.set(cacheKey, {
            timestamp: Date.now(),
            pointCount: allGridPoints.length,
            srcId: srcId,
            featureIds: featureIds,
            ringCount: processedRingCount
        });
        
        newCount++;
        processedCount++;
        
//         console.log(`✅ [GridFill] ${srcLayerId} 面 ${srcId}: 生成 ${allGridPoints.length} 个网格点 (${processedRingCount} 个外环)
//    类型: ${config.gridType}, 总面积: ${(totalArea/1000000).toFixed(3)}km²`);
    });
    
    if (newCount > 0 || skippedCount > 0) {
       // console.log(`✅ [GridFill] ${srcLayerId} (比例尺:${scale}): 新增 ${newCount} 个面, 跳过 ${skippedCount}, 总处理 ${processedCount}`);
    }
}

// ==================== AreaGridFillLayer 系统结束 ====================

// ==================== Land Mask 陆地掩膜系统（用于过滤岸上的 T 型标记） ====================
// 目标：收集陆地（LNDARE）数据，建立掩膜
//       在渲染 T 型标记时，如果锚点落在陆地上，则不渲染（返回 null）
// 
// 核心原则：
// 1. 存储所有陆地面几何体，手动遍历检查（先 extent 快速过滤，再精确判断）
// 2. 只处理陆地面要素（Polygon/MultiPolygon），跳过岸线（避免依赖 Turf.js）
// 3. 掩膜为空时不过滤（防止全部隐藏）
// 4. 增量收集：瓦片加载时自动添加到掩膜
// 5. 不依赖 zIndex，纯粹通过空间判断
// 
// 注：如果需要更精确的海陆边界，可以添加 Turf.js 并对岸线进行缓冲

const LandMask = (() => {
    const items = [];                     // 存储陆地面几何体
    const cache = new Map();              // 结果缓存（key = 坐标字符串, value = true/false）
    const LAND_BUFFER_M = 12;             // 岸线缓冲（米），保留供将来使用
    const SEARCH_PAD_M = 150;             // 查询扩展窗口（米）- 增大此值可扩大陆地覆盖范围
    const CACHE_MAX_SIZE = 2000;          // 缓存最大条目数
    const COORD_PRECISION = 10;           // 坐标精度（米）- 坐标取整到此精度作为缓存 key
    
    // 添加几何体作为掩膜
    function addGeometryAsMask(geom) {
        if (!geom) return;
        try {
            const extent = geom.getExtent();
            if (!extent || extent.length !== 4) return;
            if (extent.some(v => !isFinite(v))) return;
            
            // 直接存储几何体和范围，不使用 RBush 的自动索引
            const item = {
                extent: extent,
                geom: geom,
                minX: extent[0],
                minY: extent[1],
                maxX: extent[2],
                maxY: extent[3]
            };
            
            // 手动添加到数组，不用 RBush（避免 ol_uid 问题）
            items.push(item);
        } catch (e) {
            console.warn('[LandMask] 添加几何体失败:', e);
        }
    }
    
    // 添加要素到掩膜
    function addFeature(feature) {
        const geom = feature.getGeometry ? feature.getGeometry() : null;
        if (!geom) return;
        
        const type = geom.getType();
        
        // 🔧 暂时只处理面几何（陆地区域）
        // 岸线（线性几何）暂时跳过，避免依赖 Turf.js
        // TODO: 如果需要更精确的边界，可以添加 Turf.js 并对岸线进行缓冲
        if (type === 'LineString' || type === 'MultiLineString') {
            // 岸线跳过（不做缓冲）
            if (Math.random() < 0.01) {
                //console.log('[LandMask] 跳过岸线（线性几何），只使用陆地面');
            }
            return;
        }
        
        // 只添加面几何（Polygon/MultiPolygon）
        if (type === 'Polygon' || type === 'MultiPolygon') {
            addGeometryAsMask(geom);
        } else {
            // 调试：非面几何不添加
            if (Math.random() < 0.01) {
                //console.warn(`[LandMask] 跳过非面几何类型: ${type}`);
            }
        }
    }
    
    // 从瓦片要素中收集陆地/岸线数据
    // sourceLayerId: 可选，如果提供则直接添加所有要素，不检查属性
    function collectFromTile(features, sourceLayerId) {
        if (!features || !features.length) return;
        
        let collectedCount = 0;
        
        // 如果提供了 sourceLayerId（表示从指定图层收集），直接添加所有要素
        if (sourceLayerId) {
            for (const feature of features) {
                addFeature(feature);
                collectedCount++;
            }
        } else {
            // 否则根据要素属性判断
            for (const feature of features) {
                const props = feature.getProperties ? feature.getProperties() : {};
                // 尝试多种方式获取图层名
                const layerName = (
                    props.src_layer ||
                    props.__layer ||
                    props.layer ||
                    feature.get('src_layer') ||
                    feature.get('__layer') ||
                    feature.get('layer') ||
                    ''
                ).toLowerCase();
                
                // 匹配陆地或岸线图层
                if (layerName.includes('lndare') || layerName.includes('coalne') || layerName.includes('coastline')) {
                    addFeature(feature);
                    collectedCount++;
                }
            }
        }
        
        // 调试：每收集要素输出一次统计
        if (collectedCount > 0 && Math.random() < 0.1) {
            //console.log(`[LandMask] 本次收集 ${collectedCount} 个陆地/岸线要素，累计 ${items.length} 个`);
        }
    }
    
    // 判断点是否在陆地上（或陆地附近）
    function isOnLand(coord) {
        // 掩膜还没建好时，不过滤（防止误杀）
        if (!items.length) {
            // 调试：第一次检测到掩膜为空时输出警告
            if (Math.random() < 0.001) {
                console.warn('[LandMask] 掩膜为空，T型标记不会被过滤。请检查陆地/岸线图层是否加载。');
            }
            return false;
        }
        
        const x = coord[0];
        const y = coord[1];
        
        if (!isFinite(x) || !isFinite(y)) return false;
        
        // 🚀 性能优化：坐标取整到固定精度（10米），作为缓存 key
        const cacheKey = `${Math.round(x / COORD_PRECISION)}_${Math.round(y / COORD_PRECISION)}`;
        
        // 🚀 检查缓存
        if (cache.has(cacheKey)) {
            return cache.get(cacheKey);
        }
        
        // 缓存未命中，执行实际检查
        let result = false;
        const pad = SEARCH_PAD_M;
        
        try {
            // 手动遍历所有陆地面，检查点是否在其中或附近
            // 先用 extent 快速过滤，再用精确的 intersectsCoordinate
            for (const item of items) {
                const extent = item.extent;
                
                // 快速检查：点是否在 extent 范围内（+padding）
                if (x < extent[0] - pad || x > extent[2] + pad ||
                    y < extent[1] - pad || y > extent[3] + pad) {
                    continue; // 不在范围内，跳过
                }
                
                // 精确检查：点是否在几何体内或附近
                // 方法：检查点本身和周围8个方向的偏移点
                const checkPoints = [
                    coord,  // 中心点
                    [x + pad, y],       // 右
                    [x - pad, y],       // 左
                    [x, y + pad],       // 上
                    [x, y - pad],       // 下
                    [x + pad, y + pad], // 右上
                    [x - pad, y + pad], // 左上
                    [x + pad, y - pad], // 右下
                    [x - pad, y - pad]  // 左下
                ];
                
                // 只要有一个检查点在陆地上，就认为该 T 标记应该被隐藏
                for (const checkPoint of checkPoints) {
                    if (item.geom && item.geom.intersectsCoordinate && item.geom.intersectsCoordinate(checkPoint)) {
                        result = true;
                        break; // 找到一个就够了，立即跳出
                    }
                }
                
                if (result) break; // 已经找到，跳出外层循环
            }
        } catch (e) {
            console.warn('[LandMask] 查询失败:', e);
        }
        
        // 🚀 存入缓存（限制缓存大小）
        if (cache.size >= CACHE_MAX_SIZE) {
            // 缓存已满，清理旧的一半（LRU 简化版）
            const keysToDelete = Array.from(cache.keys()).slice(0, Math.floor(CACHE_MAX_SIZE / 2));
            keysToDelete.forEach(k => cache.delete(k));
            
            if (Math.random() < 0.01) {
                //console.log(`[LandMask] 缓存清理：删除 ${keysToDelete.length} 条旧记录`);
            }
        }
        cache.set(cacheKey, result);
        
        // 调试：第一次检测到陆地上的点时输出
        if (result && Math.random() < 0.01) {
            //console.log(`[LandMask] 检测到T标记在陆地附近: [${x.toFixed(2)}, ${y.toFixed(2)}], pad=${pad}m (已缓存)`);
        }
        
        return result;
    }
    
    // 清空掩膜
    function clear() {
        items.length = 0;
        cache.clear(); // 同时清空缓存
        //console.log('[LandMask] 掩膜和缓存已清空');
    }
    
    // 获取统计信息
    function getStats() {
        return {
            itemCount: items.length,
            bufferMeters: LAND_BUFFER_M,
            searchPadMeters: SEARCH_PAD_M,
            cacheSize: cache.size,
            cacheMaxSize: CACHE_MAX_SIZE,
            coordPrecision: COORD_PRECISION
        };
    }
    
    return {
        collectFromTile,
        isOnLand,
        clear,
        getStats
    };
})();

// 🔧 调试工具：在控制台输入 checkLandMask() 查看掩膜状态


// ==================== Land Mask 系统结束 ====================

// ==================== RestrictTicksLayer 专用系统（限制区 T 型边界标记） ====================
// 目标：为限制区（resare）边界生成真正的 T 字形标记（横线+竖线）
// 
// 🎯 RESTRN 过滤规则（最高优先级）：
// - RESTRN 包含 "1" 或 "3" → 生成 T 型标记 ✅（航道限制区）
// - RESTRN 包含 "8" → 不生成 T 型标记 ❌（排除，优先级最高）
// - 其他情况 → 不生成 T 型标记
// 
// 核心原则：
// 1. 锚点基于固定米制间距生成（世界坐标），只生成一次
// 2. T字形结构：竖线（法线方向朝内）+ 横线（沿边界切线方向）
// 3. 尺寸按 zoom 动态换算像素→米
// 4. 法线朝内判定：polygon.intersectsCoordinate(p + n*eps)
// 5. 边框已删除：仅使用T字形标记表示限制区边界
// 6. 延迟合并策略：等待渲染完成后再生成，避免 MVT 切割问题
// 7. MultiPolygon处理：遍历所有外环和内环
// 8. 统一朝向：外环和内环的T标记都朝向限制区内部（多边形内部）
//    - 外环：从外边界指向限制区内部
//    - 内环：从洞的边界指向限制区内部（洞的外部）
//
// ✅ 2024修复清单（满足全局不变量）：
// A. 残留问题：zoom < 12 时强制清空所有 hi_res 产物和在建任务
// B. 海陆过滤：框架代码就绪，启用后可检查 T 标记是否在陆地/岸线缓冲区
// C. Seam 过滤：添加重合度复判（< 0.2），防止误杀矩形真实边
// D. 幂等性：bbox 稳定性检查（500ms）+ 缓存键包含 level+etag
// E. 渲染兜底：多层 level 检查，zoom < 12 时强制隐藏 hi_res
//
// 【单源生效机制（Mutual Exclusion）+ 保守切换策略】
// 9. 任意时刻只允许一个比例尺层作为T生成源（activeScale）
// 10. 分辨率层级划分：
//     - hi_res（高精度）：8000, 12000, 15000
//     - low_res（低精度）：22000, 45000, 1210011
// 11. zoom >= 12 时：自动切换到最高精度比例尺（如8000），activeLevel = 'hi_res'
// 12. zoom < 12 时：使用低精度比例尺（如1210011底图），activeLevel = 'low_res'
// 13. 保守切换策略（避免T标记消失）：
//     - 先检查新比例尺是否有可用数据（pending或有效缓存）
//     - 如果新数据不可用，保留旧数据，不进行切换
//     - 只有新数据就绪后才清除旧level的T标记
//     - 🔥 不清除pending数据，保留用于切换回来时快速恢复
// 14. Level切换时（hi_res ↔ low_res）：
//     - 立即终止正在进行的生成任务（shouldAbortGeneration = true）
//     - 先更新activeLevel，再检查数据可用性
//     - 只有新数据可用时才清除旧level的T标记
//     - 强制刷新图层渲染（layer.changed()）
// 15. 缓存验证机制：
//     - 生成时检查缓存的features是否还在vector source中
//     - 如果缓存存在但features被清除，自动重新生成
//     - 如果缓存的比例尺不同，清除旧features并重新生成
// 16. 每个feature绑定 level 属性（'hi_res' | 'low_res'）
// 17. 渲染时严格检查：if (feature.level !== activeLevel) return null
//
// 工作流程：
// 1. 瓦片加载时：收集面片段到 pending 列表，注册比例尺为可用
// 2. 自动检查：根据当前zoom决定激活哪个比例尺
// 3. 延迟 600ms：等待瓦片加载完成+bbox稳定
// 4. 合并片段：同一 srcId 的片段合并为完整面（保留所有外环+内环）
// 5. 单源检查：只为激活比例尺生成T标记，其他比例尺跳过
// 6. 生成标记：对所有环（外环+内环）生成围绕整个边界的 T 型标记
// 7. zoom变化监听：自动切换激活比例尺，清除旧T，生成新T
//
// 验收标准：
// ✅ T 型标记位置固定，不随 zoom 漂移
// ✅ 外环：T 的竖线朝向限制区内部
// ✅ 内环：T 的竖线朝向限制区内部（洞的外部），确保两条道不会合并为一条
// ✅ 围绕整个限制区边界，包括MultiPolygon的所有部分和内环，无遗漏
// ✅ 不随渲染过程变化，渲染完成后统一生成
// ✅ 瓦片边界过滤：距离瓦片边界<50米的锚点被自动过滤，避免边界重复
// ✅ MVT seam 过滤：不对 MVT 裁剪产生的人工边界（直线边）生成 T 标记，只对真实 polygon 边界生成
//    - 检测标准：线段两端都在瓦片边界上，且方向接近水平/垂直（±2°），长度>200米
// ✅ 单源生效：同一时刻只有一个比例尺生成T标记，避免重复/冲突
// ✅ 智能切换：zoom >= 12 使用高精度，zoom < 12 使用低精度，无缝过渡
// ✅ 动态密度控制（随zoom级别自适应）：
//    - zoom<8: 不显示
//    - zoom=8: stride=64（间距约9600m，极稀疏）
//    - zoom=9: stride=32（间距约4800m）
//    - zoom=10: stride=16（间距约2400m）
//    - zoom=11: stride=8（间距约1200m）
//    - zoom=12: stride=4（间距约600m）
//    - zoom=13: stride=2（间距约300m）
//    - zoom≥14: stride=1（基础间距150m，最密集）

// 开关与默认配置
const RESTRICT_TICKS_SYSTEM_ENABLED = true; // 主开关
const RESTRICT_TICKS_LAYER_ID = 'restrict_ticks_layer';
const RESTRICT_TICKS_TARGET_SCALE = '1210011'; // 🔥 只在 1210011 比例尺上生成 T 标记

// 源图层配置
const RESTRICT_TICKS_SOURCE_LAYERS = [
    {
        srcLayerId: 'resare_merged',
        symbolType: 'restrict_tick',
        gapMeters: 100,  // 基础采样间距（米）- T型标记之间的距离（已增加以放大间距）
        tileBoundaryMargin: 50,  // 瓦片边界边距（米），距离边界小于此值的点将被过滤
        seamMarginMeters: 80,  // seam检测边距（米）
        color: '#987896',
        // 唯一ID字段优先级
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    }
];

// 🔥 简化状态管理：只记录生成状态
const restrictTicksState = {
    generationInProgress: false,  // 是否有生成任务正在进行
    shouldAbortGeneration: false  // 是否应该终止当前生成任务
};

// 内部存储：缓存（key = `${srcLayerId}|${srcId}`, value = { scale, tickCount, featureIds, ... }）
const restrictTicksCache = new Map();
let restrictTicksVectorSource = null;
let restrictTicksVectorLayer = null;

// 临时存储：收集所有瓦片中的面片段，等待渲染完成后合并
// key = `${srcLayerId}|${srcId}`, value = { srcLayerId, srcId, config, features, lastUpdate, bbox }
const restrictTicksPendingFeatures = new Map();
let restrictTicksGenerationTimer = null;

// 工具：WebMercator 像素-米换算
function metersPerPixel(z, latDeg) {
    const R = 156543.03392; // m/px at equator for z=0, tileSize=256
    return (R * Math.cos(latDeg * Math.PI / 180)) / Math.pow(2, z);
}

// 创建或获取 T 型标记图层
function createOrGetRestrictTicksLayer() {
    if (restrictTicksVectorLayer && restrictTicksVectorSource) return restrictTicksVectorLayer;
    
    restrictTicksVectorSource = new ol.source.Vector({ features: [] });
    restrictTicksVectorLayer = new ol.layer.Vector({
        source: restrictTicksVectorSource,
        style: function(feature, resolution) {
            const view = map ? map.getView() : null;
            if (!view) return null;
            
            // 🎯 陆地掩膜过滤：直接读取生成时存储的陆地检测结果，避免每次渲染都查询（性能优化）
            const isOnLand = feature.get('is_on_land');
            if (isOnLand === true) {
                return null; // 锚点在陆地上，隐藏此 T 标记
            }
            
            const z = Math.round(view.getZoom());
            
            // 🔥 zoom级别过滤：只在zoom >= 8时显示
            if (z < 8) return null;
            
            // 根据zoom级别动态控制显示密度（stride步长）
            // 随着zoom增大，stride减小，T标记显示更密集
            // zoom=8: stride=64 (显示极少，间距最大)
            // zoom=9: stride=32 (间距较大)
            // zoom=10: stride=16 (间距大)
            // zoom=11: stride=8 (间距中等)
            // zoom=12: stride=4 (间距较小)
            // zoom=13: stride=2 (间距小)
            // zoom>=14: stride=1 (显示全部，最密集)
            let stride = 1;
            if (z === 8) {
                stride = 64;
            } else if (z === 9) {
                stride = 32;
            } else if (z === 10) {
                stride = 16;
            } else if (z === 11) {
                stride = 8;
            } else if (z === 12) {
                stride = 4;
            } else if (z === 13) {
                stride = 2;
            } else if (z >= 14) {
                stride = 1;  // 显示全部
            }
            
            // 通过index过滤，只显示部分T标记，实现随zoom变化的间距效果
            const index = feature.get('index') || 0;
            if (index % stride !== 0) return null;
            
            // 像素参数 - 按 zoom 插值
            let lenPx, offPx, widthPx, crossLenPx;  // crossLenPx = T字横线长度
            if (z <= 12) {
                lenPx = 5; offPx = 1.5; widthPx = 1.2; crossLenPx = 8;
            } else if (z <= 14) {
                lenPx = 7; offPx = 1.8; widthPx = 1.6; crossLenPx = 10;
            } else if (z <= 16) {
                lenPx = 9; offPx = 2.0; widthPx = 2.0; crossLenPx = 12;
            } else {
                lenPx = 11; offPx = 2.2; widthPx = 2.4; crossLenPx = 14;
            }
            
            const lat = feature.get('lat') || 0;
            const mpp = metersPerPixel(z, lat);
            const lenM = lenPx * mpp;
            const offM = offPx * mpp;
            const crossLenM = crossLenPx * mpp;  // 横线长度（米）
            
            // 获取锚点坐标（用于计算 T 字形几何）
            const ax = feature.get('anchor_x');
            const ay = feature.get('anchor_y');
            const nx = feature.get('nx');
            const ny = feature.get('ny');
            const tx = feature.get('tx') || 1;  // 切线X分量
            const ty = feature.get('ty') || 0;  // 切线Y分量
            const ringType = feature.get('ring_type') || 'exterior';
            
            // 注意：法线方向已经在生成时统一处理，外环和内环都指向限制区内部
            // 不需要额外的镜像处理
            
            // T字形结构：
            // 1. 竖线（法线方向）：从锚点向内
            // 2. 横线（切线方向）：在竖线末端，沿边界
            
            // 竖线起点 = 锚点沿法线内移 offM
            const vertStartX = ax + nx * offM;
            const vertStartY = ay + ny * offM;
            // 竖线终点 = 起点再沿法线前进 lenM
            const vertEndX = vertStartX + nx * lenM;
            const vertEndY = vertStartY + ny * lenM;
            
            // 横线中心点 = 竖线终点
            const crossCenterX = vertEndX;
            const crossCenterY = vertEndY;
            // 横线两端（沿切线方向左右延伸 crossLenM/2）
            const halfCross = crossLenM / 2;
            const crossLeft = [crossCenterX - tx * halfCross, crossCenterY - ty * halfCross];
            const crossRight = [crossCenterX + tx * halfCross, crossCenterY + ty * halfCross];
            
            // 创建T字形几何：先画竖线，再画横线
            const tGeom = new ol.geom.MultiLineString([
                [[vertStartX, vertStartY], [vertEndX, vertEndY]],  // 竖线
                [crossLeft, crossRight]  // 横线
            ]);
            
            return new ol.style.Style({
                geometry: tGeom,
                stroke: new ol.style.Stroke({
                    color: 'rgba(152, 120, 150, 0.9)',  // #987896, 90% 透明度（更清晰）
                    width: widthPx,
                    lineCap: 'butt',
                     lineJoin: 'miter'
                 }),
                 zIndex: 100000  // 🎯 比所有比例尺的陆地图层（0~50000）都低，确保被陆地遮挡
             });
         },
         visible: true,
         zIndex: 100000,  // 🎯 比所有比例尺的陆地图层（0~50000）都低，确保被陆地遮挡
         updateWhileAnimating: true,
         updateWhileInteracting: true
    });
    
    restrictTicksVectorLayer.set('id', RESTRICT_TICKS_LAYER_ID);
    restrictTicksVectorLayer.set('layerName', '限制区 T 型边界标记层');
    return restrictTicksVectorLayer;
}

// 获取要素的唯一ID
function getRestrictTicksFeatureId(feature, config) {
    const props = feature.getProperties();
    for (const field of config.idFields) {
        if (props[field] != null) return String(props[field]);
    }
    return `fallback_${feature.ol_uid || Math.random().toString(36).substr(2, 9)}`;
}

// 🎯 判断是否为航道限制区（是否应该生成 T 型标记）
// 规则：
// - RESTRN 包含 "1" 或 "3" → 生成 T 型标记 ✅
// - RESTRN 包含 "8" → 不生成 T 型标记 ❌（优先级最高）
// - 其他情况 → 不生成 T 型标记
function isChannelResare(feature) {
    const props = feature.getProperties ? feature.getProperties() : feature;
    
    // 尝试获取 RESTRN 字段（大小写兼容）
    let restrn = props.RESTRN || props.restrn || props.Restrn;
    
    if (restrn == null || restrn === '') {
        return false; // 没有 RESTRN 字段，不生成
    }
    
    // 统一转换为字符串数组
    let codes = [];
    if (Array.isArray(restrn)) {
        // 已经是数组，转换每个元素为字符串
        codes = restrn.map(String);
    } else if (typeof restrn === 'string') {
        // 字符串：可能是 "1"，"1,3"，"[1,3]" 等格式
        // 移除括号、引号、空格，然后按逗号分割
        codes = restrn.replace(/[\[\]\s"']/g, '').split(',').filter(c => c.length > 0).map(String);
    } else {
        // 数字或其他类型，直接转字符串
        codes = [String(restrn)];
    }
    
    // 🔥 规则 1：如果包含 "8"，一律排除（优先级最高）
    if (codes.includes("8")) {
        return false;
    }
    
    // 🔥 规则 2：如果包含 "1" 或 "3"，则生成 T 型标记
    if (codes.includes("1") || codes.includes("3")) {
        return true;
    }
    
    // 🔥 规则 3：其他情况不处理
    return false;
}

// 辅助函数：遍历几何体的所有环（外环+内环，支持 Polygon 和 MultiPolygon）
// callback(ring, polygon, ringIndex, ringType)
// - ring: LinearRing 对象
// - polygon: 包含该环的 Polygon
// - ringIndex: 环索引（0=外环，1+=内环）
// - ringType: 'exterior' | 'interior'
function forEachRing(geometry, callback) {
    if (!geometry) return;
    
    const geomType = geometry.getType();
    if (geomType === 'Polygon') {
        // 处理外环
        const exteriorRing = geometry.getLinearRing(0);
        if (exteriorRing) callback(exteriorRing, geometry, 0, 'exterior');
        
        // 处理所有内环（洞）
        const numInteriorRings = geometry.getLinearRingCount() - 1;
        for (let i = 0; i < numInteriorRings; i++) {
            const interiorRing = geometry.getLinearRing(i + 1);
            if (interiorRing) callback(interiorRing, geometry, i + 1, 'interior');
        }
    } else if (geomType === 'MultiPolygon') {
        geometry.getPolygons().forEach(polygon => {
            // 处理外环
            const exteriorRing = polygon.getLinearRing(0);
            if (exteriorRing) callback(exteriorRing, polygon, 0, 'exterior');
            
            // 处理所有内环（洞）
            const numInteriorRings = polygon.getLinearRingCount() - 1;
            for (let i = 0; i < numInteriorRings; i++) {
                const interiorRing = polygon.getLinearRing(i + 1);
                if (interiorRing) callback(interiorRing, polygon, i + 1, 'interior');
            }
        });
    }
}

// 辅助函数：仅遍历外环（向后兼容）
function forEachExteriorRing(geometry, callback) {
    if (!geometry) return;
    
    const geomType = geometry.getType();
    if (geomType === 'Polygon') {
        const ring = geometry.getLinearRing(0);
        if (ring) callback(ring, geometry);
    } else if (geomType === 'MultiPolygon') {
        geometry.getPolygons().forEach(polygon => {
            const ring = polygon.getLinearRing(0);
            if (ring) callback(ring, polygon);
        });
    }
}

// 检测点是否接近瓦片边界
// coord: [x, y] in EPSG:3857
// zoom: 当前zoom级别
// marginMeters: 边界边距（米），距离边界小于此值则认为在边界上
function isNearTileBoundary(coord, zoom, marginMeters = 50) {
    const [x, y] = coord;
    
    // Web Mercator 世界范围（EPSG:3857）
    const WORLD_SIZE = 40075016.68; // 地球周长（米）
    const ORIGIN = WORLD_SIZE / 2; // 原点偏移
    
    // 计算当前zoom级别下每个瓦片的大小（米）
    const numTiles = Math.pow(2, zoom);
    const tileSize = WORLD_SIZE / numTiles;
    
    // 将坐标转换为相对于左上角原点的坐标
    const relX = x + ORIGIN;
    const relY = ORIGIN - y; // Y轴翻转
    
    // 计算点在瓦片内的位置（相对于瓦片左上角）
    const inTileX = relX % tileSize;
    const inTileY = relY % tileSize;
    
    // 计算到各边界的距离
    const distToLeft = inTileX;
    const distToRight = tileSize - inTileX;
    const distToTop = inTileY;
    const distToBottom = tileSize - inTileY;
    
    // 检测是否接近任何边界
    const minDist = Math.min(distToLeft, distToRight, distToTop, distToBottom);
    
    return minDist < marginMeters;
}

// 检测线段是否可能是 MVT 裁剪产生的人工边界
// 判断标准（简化版）：
// 1. 线段两端都接近瓦片边界（80米内）
// 2. 线段方向与瓦片边界平行（接近水平或垂直，±2°以内）
// 3. 线段长度 > 200米（过滤短边）
function isSegmentOnTileSeam(segStart, segEnd, zoom, marginMeters = 80) {
    // 计算线段长度
    const dx = segEnd[0] - segStart[0];
    const dy = segEnd[1] - segStart[1];
    const segLength = Math.sqrt(dx * dx + dy * dy);
    
    // 短边不判定为seam
    if (segLength < 200) return false;
    
    // 检查两个端点是否都接近瓦片边界
    const startNearBoundary = isNearTileBoundary(segStart, zoom, marginMeters);
    const endNearBoundary = isNearTileBoundary(segEnd, zoom, marginMeters);
    
    if (!startNearBoundary || !endNearBoundary) {
        return false;
    }
    
    // 计算线段与水平/垂直方向的夹角（±2°）
    const angleRad = Math.atan2(Math.abs(dy), Math.abs(dx));
    const angleDeg = angleRad * 180 / Math.PI;
    
    // 必须接近水平或垂直
    const isNearHorizontal = angleDeg < 2 || angleDeg > 178;
    const isNearVertical = Math.abs(angleDeg - 90) < 2;
    
    return isNearHorizontal || isNearVertical;
}

// 从LinearRing生成 T 型锚点 + 法线
// ring: LinearRing 对象或坐标数组
// polygon: 用于内外判断的Polygon
// ringType: 'exterior' | 'interior'
function buildRestrictTicksForRing(ring, polygon3857, config, ringType = 'exterior') {
    const gapM = config.gapMeters || 80;
    const eps = 0.2; // 20cm 内外测试
    const tileBoundaryMargin = config.tileBoundaryMargin || 50; // 瓦片边界边距（米）
    
    // 获取环的坐标
    let coords;
    if (ring.getCoordinates) {
        // LinearRing 对象
        coords = ring.getCoordinates();
    } else if (Array.isArray(ring)) {
        // 坐标数组
        coords = ring;
    } else {
        console.warn('[RestrictTicks] 无效的环类型');
        return [];
    }
    
    // 计算周长（米）
    let totalLength = 0;
    const segments = [];
    for (let i = 0; i < coords.length - 1; i++) {
        const a = coords[i], b = coords[i + 1];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const segLen = Math.sqrt(dx * dx + dy * dy);
        segments.push({ start: a, end: b, length: segLen });
        totalLength += segLen;
    }
    
    if (totalLength < gapM) return [];
    
    // 辅助：在弧长 s 处取坐标 + 切线 + 所在线段
    function pointAndTangentAt(meter) {
        let acc = 0;
        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (acc + seg.length >= meter) {
                const t = (meter - acc) / seg.length;
                const x = seg.start[0] + (seg.end[0] - seg.start[0]) * t;
                const y = seg.start[1] + (seg.end[1] - seg.start[1]) * t;
                // 切线（单位化）
                const tx = (seg.end[0] - seg.start[0]) / seg.length;
                const ty = (seg.end[1] - seg.start[1]) / seg.length;
                return { 
                    p: [x, y], 
                    t: [tx, ty],
                    segment: seg  // 返回所在线段
                };
            }
            acc += seg.length;
        }
        // 末尾
        const seg = segments[segments.length - 1];
        return { 
            p: seg.end.slice(), 
            t: [(seg.end[0] - seg.start[0]) / seg.length, (seg.end[1] - seg.start[1]) / seg.length],
            segment: seg
        };
    }
    
    // 生成锚点
    const tickFeatures = [];
    let filteredByBoundary = 0; // 统计被边界过滤的点数
    let filteredBySeam = 0; // 统计被 MVT seam 过滤的点数
    
    // 使用多个zoom级别检测边界，确保在常用zoom下都不在边界上
    const checkZoomLevels = [10, 11, 12, 13]; // 检测这些zoom级别的瓦片边界
    
    for (let s = gapM / 2; s < totalLength - gapM / 2; s += gapM) {
        const { p, t, segment } = pointAndTangentAt(s);
        
        // 检测所在线段是否为 MVT 裁剪产生的 seam（在任何常用zoom级别下）
        let onTileSeam = false;
        for (const checkZoom of checkZoomLevels) {
            if (isSegmentOnTileSeam(segment.start, segment.end, checkZoom, tileBoundaryMargin)) {
                onTileSeam = true;
                break;
            }
        }
        
        // 如果线段在瓦片seam上，跳过此锚点
        if (onTileSeam) {
            filteredBySeam++;
            continue;
        }
        
        // 检测点是否接近瓦片边界（在任何常用zoom级别下）
        let nearBoundary = false;
        for (const checkZoom of checkZoomLevels) {
            if (isNearTileBoundary(p, checkZoom, tileBoundaryMargin)) {
                nearBoundary = true;
                break;
            }
        }
        
        // 如果接近边界，跳过此锚点
        if (nearBoundary) {
            filteredByBoundary++;
            continue;
        }
        
        // 计算右法线（顺时针旋转90度）和左法线
        // 右法线: n_right = rotate_cw_90(t) = (ty, -tx)
        // 左法线: n_left = rotate_ccw_90(t) = (-ty, tx)
        
        // 对于标准的GeoJSON多边形：
        // - 外环：逆时针，右法线指向内部
        // - 内环：顺时针，左法线指向洞的内部（即多边形的外部）
        
        // 初始方向：外环用右法线，内环用左法线
        let nx, ny;
        if (ringType === 'exterior') {
            // 外环：取右法线（应该指向内部）
            nx = t[1];
            ny = -t[0];
        } else {
            // 内环：取左法线（应该指向孔的内部，即多边形的外部）
            nx = -t[1];
            ny = t[0];
        }
        
        // 单位化
        const nlen = Math.hypot(nx, ny) || 1;
        nx /= nlen;
        ny /= nlen;
        
        // 验证法线方向：测试 p + n*eps 是否在 polygon 内
        const testPt = [p[0] + nx * eps, p[1] + ny * eps];
        const isInside = polygon3857.intersectsCoordinate(testPt);
        
        // 对于外环：法线应朝向面内部（isInside=true）
        // 对于内环：法线应朝向洞的外部，即多边形内部（isInside=true）
        // 因此两种情况都应该 isInside=true
        
        if (!isInside) {
            // 法线方向错误，取反
            nx = -nx;
            ny = -ny;
        }
        
        // 镜像：让T标记朝向内部而不是外部
        nx = -nx;
        ny = -ny;
        
        // 创建锚点要素（保存切线信息用于渲染T字形）
        const lonlat = ol.proj.toLonLat(p, 'EPSG:3857');
        const tickFeature = {
            coord: p,
            anchor_x: p[0],
            anchor_y: p[1],
            nx: nx,
            ny: ny,
            tx: t[0],  // 切线X分量
            ty: t[1],  // 切线Y分量
            lat: lonlat[1]
        };
        
        tickFeatures.push(tickFeature);
    }
 
    return tickFeatures;
}

// 收集面片段（瓦片加载时调用）
function collectRestrictTicksFeatures(srcLayerId, features, scale) {
    if (!RESTRICT_TICKS_SYSTEM_ENABLED) return;
    
    // 🔥 只处理 1210011 比例尺
    if (scale !== RESTRICT_TICKS_TARGET_SCALE) return;
    
    const config = RESTRICT_TICKS_SOURCE_LAYERS.find(c => c.srcLayerId === srcLayerId);
    if (!config) return;
    
    features.forEach(feature => {
        const props = feature.getProperties();
        const geometry = feature.getGeometry();
        
        // 🎯 首先判断 RESTRN：只处理航道限制区（包含 "1" 或 "3"，不包含 "8"）
        if (!isChannelResare(feature)) {
            // 不是航道限制区，直接跳过，不生成 T 型标记
            return;
        }
        
        // 仅处理面要素
        const geomType = geometry ? geometry.getType() : null;
        
        // 调试：检测非面要素（可能被错误处理）
        if (!geomType) {
            console.warn(`[RestrictTicks] 发现无几何体的要素:`, props);
            return;
        }
        
        if (geomType === 'LineString' || geomType === 'MultiLineString') {
            console.warn(`[RestrictTicks] 检测到线性几何 ${geomType}，跳过（不应该为线生成T标记）:`, {
                srcId: getRestrictTicksFeatureId(feature, config),
                props: props
            });
            return;
        }
        
        if (geomType !== 'Polygon' && geomType !== 'MultiPolygon') {
            console.warn(`[RestrictTicks] 跳过非面几何类型: ${geomType}`);
            return;
        }
        
        const srcId = getRestrictTicksFeatureId(feature, config);
        const cacheKey = `${srcLayerId}|${srcId}`;
        
        // 收集到 pending 列表（可能是切割片段）
        if (!restrictTicksPendingFeatures.has(cacheKey)) {
            restrictTicksPendingFeatures.set(cacheKey, {
                srcLayerId,
                srcId,
                scale,  // ✅ 存储比例尺信息
                config,
                features: [],
                lastUpdate: Date.now()
            });
        } else {
            // 更新已存在的pending项
            const pending = restrictTicksPendingFeatures.get(cacheKey);
            pending.lastUpdate = Date.now();
        }
        
        restrictTicksPendingFeatures.get(cacheKey).features.push(feature);
    });
    
    // 延迟生成：等待 600ms 无新瓦片后再统一生成
    if (restrictTicksGenerationTimer) {
        clearTimeout(restrictTicksGenerationTimer);
    }
    
    restrictTicksGenerationTimer = setTimeout(() => {
        generateRestrictTicksFromPending();
    }, 600);
}

// 从 pending 列表生成 T 型标记（渲染完成后调用）
function generateRestrictTicksFromPending() {
    if (restrictTicksPendingFeatures.size === 0) return;
    
    // 标记生成任务开始
    restrictTicksState.generationInProgress = true;
    restrictTicksState.shouldAbortGeneration = false;
    
    //console.log(`🔄 [RestrictTicks] 开始生成 T 型标记，待处理面数: ${restrictTicksPendingFeatures.size}`);
    
    let totalNew = 0;
    let totalSkipped = 0;
    
    // 🚀 性能优化：收集所有要添加的 features，最后一次性批量添加，只触发一次渲染
    const allNewFeatures = [];
    
    restrictTicksPendingFeatures.forEach((item, cacheKey) => {
        // 中断检查
        if (restrictTicksState.shouldAbortGeneration) {
            return;
        }
        
        const { srcLayerId, srcId, scale, config, features } = item;  // ✅ 解构时获取 scale
        
        // 检查是否已缓存
        if (restrictTicksCache.has(cacheKey)) {
            const cached = restrictTicksCache.get(cacheKey);
            
            // 验证features是否还在source中
            let allFeaturesExist = true;
            if (cached.featureIds && cached.featureIds.length > 0) {
                const firstFeature = restrictTicksVectorSource.getFeatureById(cached.featureIds[0]);
                if (!firstFeature) {
                    allFeaturesExist = false;
                }
            }
            
            if (allFeaturesExist) {
                totalSkipped++;
                return; // 缓存有效，跳过
            } else {
                // 缓存存在但features被清除了，移除缓存并重新生成
                restrictTicksCache.delete(cacheKey);
            }
        }
        
        // 合并所有片段的几何体
        let mergedGeometry = null;
        
        if (features.length === 1) {
            // 只有一个片段，直接使用
            mergedGeometry = features[0].getGeometry();
        } else {
            // 🔥 多个片段：使用几何并集（union）来真正合并，消除MVT切割边界
            // 原因：MVT瓦片切割会产生矩形片段，简单组合成MultiPolygon会保留切割边界
            // 解决：使用几何并集操作，将重叠/相邻的片段合并成连续的面
            
            try {
                // 先收集所有几何对象
                let unionGeometry = null;
                
                for (let i = 0; i < features.length; i++) {
                    const geom = features[i].getGeometry();
                    const geomType = geom.getType();
                    
                    // 只处理多边形
                    if (geomType !== 'Polygon' && geomType !== 'MultiPolygon') {
                        console.warn(`[RestrictTicks] 合并时发现非多边形几何 ${geomType}，已跳过`);
                        continue;
                    }
                    
                    if (unionGeometry === null) {
                        // 第一个几何体，直接使用
                        unionGeometry = geom.clone();
                    } else {
                        // 使用 JSTS 库进行几何并集操作（如果可用）
                        // OpenLayers 没有内置的 union 操作，我们使用简化的合并策略
                        
                        // 策略：检查是否有重叠，如果有重叠则只保留较大的
                        const unionExtent = unionGeometry.getExtent();
                        const geomExtent = geom.getExtent();
                        
                        // 检查是否相交
                        const intersects = ol.extent.intersects(unionExtent, geomExtent);
                        
                        if (intersects) {
                            // 有重叠，比较面积，保留较大的
                            const unionArea = unionGeometry.getArea ? unionGeometry.getArea() : 0;
                            const geomArea = geom.getArea ? geom.getArea() : 0;
                            
                            if (geomArea > unionArea) {
                                // 新片段更大，替换
                                unionGeometry = geom.clone();
                                //console.log(`[RestrictTicks] ${srcLayerId} 面 ${srcId}: 检测到重叠片段，保留较大面积 (${Math.round(geomArea)}m² > ${Math.round(unionArea)}m²)`);
                            } else {
                                // 保持原有的较大面
                                //console.log(`[RestrictTicks] ${srcLayerId} 面 ${srcId}: 检测到重叠片段，跳过较小面积 (${Math.round(geomArea)}m² < ${Math.round(unionArea)}m²)`);
                            }
                        } else {
                            // 没有重叠，组合成 MultiPolygon
                            const polygons = [];
                            
                            // 从 unionGeometry 提取所有多边形
                            if (unionGeometry.getType() === 'Polygon') {
                                polygons.push(unionGeometry);
                            } else if (unionGeometry.getType() === 'MultiPolygon') {
                                polygons.push(...unionGeometry.getPolygons());
                            }
                            
                            // 从当前几何体提取多边形
                            if (geomType === 'Polygon') {
                                polygons.push(geom);
                            } else if (geomType === 'MultiPolygon') {
                                polygons.push(...geom.getPolygons());
                            }
                            
                            // 组合成新的 MultiPolygon
                            if (polygons.length === 1) {
                                unionGeometry = polygons[0].clone();
                            } else {
                                const multiCoords = polygons.map(p => p.getCoordinates());
                                unionGeometry = new ol.geom.MultiPolygon(multiCoords);
                            }
                        }
                    }
                }
                
                mergedGeometry = unionGeometry;
                
            } catch (e) {
                console.error(`[RestrictTicks] ${srcLayerId} 面 ${srcId}: 合并失败`, e);
                // 失败时回退到简单合并
                const allPolygonCoords = [];
                features.forEach(f => {
                    const geom = f.getGeometry();
                    const geomType = geom.getType();
                    if (geomType === 'Polygon') {
                        allPolygonCoords.push(geom.getCoordinates());
                    } else if (geomType === 'MultiPolygon') {
                        geom.getPolygons().forEach(p => {
                            allPolygonCoords.push(p.getCoordinates());
                        });
                    }
                });
                if (allPolygonCoords.length > 0) {
                    mergedGeometry = allPolygonCoords.length === 1 
                        ? new ol.geom.Polygon(allPolygonCoords[0])
                        : new ol.geom.MultiPolygon(allPolygonCoords);
                }
            }
        }
        
        if (!mergedGeometry) {
            console.warn(`[RestrictTicks] ${srcLayerId} 面 ${srcId}: 无法合并几何，跳过`);
            totalSkipped++;
            return;
        }
        
        // 最终验证：确保是多边形
        const finalGeomType = mergedGeometry.getType();
        if (finalGeomType !== 'Polygon' && finalGeomType !== 'MultiPolygon') {
            console.error(`[RestrictTicks] ${srcLayerId} 面 ${srcId}: 合并后得到非多边形几何 ${finalGeomType}，跳过`);
            totalSkipped++;
            return;
        }
        
        // 对所有环生成 T 型标记锚点（外环+内环）
        const allTicks = [];
        let exteriorRingCount = 0;
        let interiorRingCount = 0;
        
        forEachRing(mergedGeometry, (ring, polygon, ringIndex, ringType) => {
            // 验证环的坐标数量
            const ringCoords = ring.getCoordinates ? ring.getCoordinates() : ring;
            if (!ringCoords || ringCoords.length < 3) {
                console.warn(`[RestrictTicks] ${srcLayerId} 面 ${srcId}: ${ringType} 环#${ringIndex} 坐标点太少 (${ringCoords.length})，跳过`);
                return;
            }
            
            const ticks = buildRestrictTicksForRing(ring, polygon, config, ringType);
            // 给每个tick添加ringType信息，用于渲染时判断镜像
            ticks.forEach(tick => {
                tick.ringType = ringType;
            });
            allTicks.push(...ticks);
            
            if (ringType === 'exterior') {
                exteriorRingCount++;
            } else {
                interiorRingCount++;
            }
            
            // 采样调试：记录环的详情
            if (Math.random() < 0.1) { // 10%采样
                //console.log(`[RestrictTicks] 处理 ${ringType} 环: ${ticks.length} 个T标记, ${ringCoords.length} 个顶点`);
            }
        });
        
        const ticks = allTicks;
        
        if (ticks.length === 0) {
            totalSkipped++;
            return;
        }
        
        // 为每个锚点创建要素（收集到全局数组，最后统一添加）
        const featureIds = [];
        
        ticks.forEach((tick, index) => {
            const tickFeatureId = `restrictTick_${srcLayerId}_${srcId}_${index}`;
            
            // 🚀 性能优化：在生成时检查陆地掩膜，结果存储到属性中，避免每次渲染都查询
            const anchor = [tick.anchor_x, tick.anchor_y];
            const isOnLand = LandMask.isOnLand(anchor);
            
            const tickFeature = new ol.Feature({
                geometry: new ol.geom.Point(tick.coord),
                // 核心元数据
                id: tickFeatureId,
                src_layer: srcLayerId,
                src_id: srcId,
                scale: scale,  // ✅ 记录来自哪个比例尺（如 '1210011', '8000' 等）
                anchor_x: tick.anchor_x,
                anchor_y: tick.anchor_y,
                nx: tick.nx,
                ny: tick.ny,
                tx: tick.tx,
                ty: tick.ty,
                lat: tick.lat,
                ring_type: tick.ringType || 'exterior',
                index: index,
                gen_ts: Date.now(),
                // 🎯 存储陆地检测结果，渲染时直接使用，不再重复查询
                is_on_land: isOnLand
            });
            
            tickFeature.setId(tickFeatureId);
            allNewFeatures.push(tickFeature); // 添加到全局数组
            featureIds.push(tickFeatureId);
        });
        
        // 标记为已缓存
        restrictTicksCache.set(cacheKey, {
            timestamp: Date.now(),
            tickCount: ticks.length,
            srcId: srcId,
            featureIds: featureIds,
            mergedFrom: features.length
        });
        
        totalNew++;
        
        // 详细日志
        const ringInfo = interiorRingCount > 0 
            ? `${exteriorRingCount} 个外环 + ${interiorRingCount} 个内环`
            : `${exteriorRingCount} 个外环`;
        
        //console.log(`✅ [RestrictTicks] ${srcLayerId} 面 ${srcId}: 生成 ${ticks.length} 个 T 型标记 (比例尺:${scale}, ${ringInfo}, 合并自 ${features.length} 个片段, 间距:${config.gapMeters}m)`);
    });
    
    // 🚀 批量添加所有收集的 features，只触发一次渲染（性能优化）
    if (allNewFeatures.length > 0) {
        //console.log(`🚀 [RestrictTicks] 批量添加 ${allNewFeatures.length} 个 T 型标记 features...`);
        restrictTicksVectorSource.addFeatures(allNewFeatures);
        //console.log(`✅ [RestrictTicks] 批量添加完成，只触发一次渲染`);
    }
    
    // 标记生成任务结束
    restrictTicksState.generationInProgress = false;
    
    //console.log(`✅ [RestrictTicks] 生成完成: 新增 ${totalNew} 个面, 跳过 ${totalSkipped}, 共 ${allNewFeatures.length} 个 T 标记`);
    
    // 🎯 T 标记生成完成后，自动生成边界图标
    if (RESTRICT_BOUNDARY_ICON_ENABLED && allNewFeatures.length > 0) {
        // 延迟一点点，确保 T 标记已经完全添加到 source
        setTimeout(() => {
            generateRestrictBoundaryIconsFromTicks();
        }, 100);
    }
}

// ==================== RestrictTicksLayer 系统结束 ====================

// ==================== RestrictBoundaryIconLayer 专用系统（限制区边界图标） ====================
// 目标：在限制区边界线段上显示图标，复用 T 型标记的锚点位置
// 
// 核心特性：
// 1. 复用 RestrictTicks 的锚点位置（已经过滤、去重、约束处理）
// 2. 支持多个图标循环显示（如 resare1.png, resare2.png 轮流显示）
// 3. 自动去重：相邻图标重叠时只显示一个（使用 declutter）
// 4. 缩放自适应：地图缩放时图标也相应缩放
// 5. 独立管理：可单独控制显示/隐藏
//
// 工作流程：
// 1. 监听 RestrictTicks 生成完成事件
// 2. 从 restrictTicksVectorSource 读取已生成的 T 标记锚点
// 3. 在这些锚点上创建图标 features（循环使用配置的图标）
// 4. 渲染时根据 zoom 动态调整图标大小

// 开关与默认配置
const RESTRICT_BOUNDARY_ICON_ENABLED = true; // 主开关
const RESTRICT_BOUNDARY_ICON_LAYER_ID = 'restrict_boundary_icon_layer';
const RESTRICT_BOUNDARY_ICON_STRIDE = 20; // 🎯 额外的间隔倍数（在 T 标记基础上再间隔多少倍）

// 图标配置：按顺序循环显示
const RESTRICT_BOUNDARY_ICONS = [
    'legend_out/resare/resare1.png',
    'legend_out/resare/resare2.png'
];

// 内部存储
let restrictBoundaryIconVectorSource = null;
let restrictBoundaryIconVectorLayer = null;
const restrictBoundaryIconCache = new Map(); // 缓存：key = tickFeatureId, value = iconFeatureId

// 创建或获取边界图标图层
function createOrGetRestrictBoundaryIconLayer() {
    if (restrictBoundaryIconVectorLayer && restrictBoundaryIconVectorSource) {
        return restrictBoundaryIconVectorLayer;
    }
    
    restrictBoundaryIconVectorSource = new ol.source.Vector({ features: [] });
    restrictBoundaryIconVectorLayer = new ol.layer.Vector({
        source: restrictBoundaryIconVectorSource,
        style: function(feature, resolution) {
            const view = map ? map.getView() : null;
            if (!view) return null;
            
            const z = Math.round(view.getZoom());
            
            // 🔥 zoom级别过滤：只在zoom >= 10时显示
            if (z < 10) return null;
            
            // 🎯 陆地掩膜过滤：直接读取存储的陆地检测结果
            const isOnLand = feature.get('is_on_land');
            if (isOnLand === true) {
                return null; // 锚点在陆地上，隐藏图标
            }
            
            // 根据zoom级别控制显示密度（与 T 标记同步，但再扩大倍数）
            let baseStride = 1;
            if (z === 10) {
                baseStride = 16;
            } else if (z === 11) {
                baseStride = 8;
            } else if (z === 12) {
                baseStride = 4;
            } else if (z >= 13) {
                baseStride = 2;
            }
            
            // 🎯 在 T 标记密度基础上，再扩大 RESTRICT_BOUNDARY_ICON_STRIDE 倍
            const finalStride = baseStride * RESTRICT_BOUNDARY_ICON_STRIDE;
            
            const index = feature.get('index') || 0;
            if (index % finalStride !== 0) return null;
            
            // 🔄 使用显示序号（而非原始index）来循环图标，确保显示的图标依次循环
            const displayIndex = feature.get('display_index') || 0;
            const iconCount = RESTRICT_BOUNDARY_ICONS.length;
            const iconIndex = displayIndex % iconCount;
            const expectedIconPath = RESTRICT_BOUNDARY_ICONS[iconIndex];
            
            // 验证图标路径是否正确（用于调试）
            const actualIconPath = feature.get('icon_path');
            if (actualIconPath !== expectedIconPath) {
                // 更新为正确的图标路径
                feature.set('icon_path', expectedIconPath);
            }
            
            // 获取图标路径
            const iconPath = feature.get('icon_path');
            if (!iconPath) return null;
            
            // 根据 zoom 动态调整图标大小
            let scale = 0.5; // 基础缩放（已放大）
            if (z <= 10) {
                scale = 0.35;
            } else if (z <= 12) {
                scale = 0.5;
            } else if (z <= 14) {
                scale = 0.7;
            } else {
                scale = 0.9;
            }
            
            return new ol.style.Style({
                image: new ol.style.Icon({
                    src: iconPath,
                    scale: scale,
                    anchor: [0.5, 0.5],
                    anchorXUnits: 'fraction',
                    anchorYUnits: 'fraction',
                    opacity: 0.9
                }),
                zIndex: 100001 // 比 T 标记稍高
            });
        },
        visible: true,
        zIndex: 100001,
        declutter: true, // 🎯 自动去重，重叠时只显示一个
        updateWhileAnimating: true,
        updateWhileInteracting: true
    });
    
    restrictBoundaryIconVectorLayer.set('id', RESTRICT_BOUNDARY_ICON_LAYER_ID);
    restrictBoundaryIconVectorLayer.set('layerName', '限制区边界图标层');
    return restrictBoundaryIconVectorLayer;
}

// 从 T 标记生成边界图标
function generateRestrictBoundaryIconsFromTicks() {
    if (!RESTRICT_BOUNDARY_ICON_ENABLED || !restrictTicksVectorSource) return;
    
    //console.log('🔄 [RestrictBoundaryIcon] 开始从 T 标记生成边界图标...');
    
    // 获取所有 T 标记 features
    const tickFeatures = restrictTicksVectorSource.getFeatures();
    if (!tickFeatures || tickFeatures.length === 0) {
        //console.log('⚠️ [RestrictBoundaryIcon] 没有找到 T 标记，跳过图标生成');
        return;
    }
    
    // 清空旧的图标
    restrictBoundaryIconVectorSource.clear();
    restrictBoundaryIconCache.clear();
    
    // 批量收集所有图标 features
    const allIconFeatures = [];
    const iconCount = RESTRICT_BOUNDARY_ICONS.length;
    
    // 🎯 计数器：只计算会显示的图标，用于正确循环
    let displayCounter = 0;
    
    tickFeatures.forEach((tickFeature, idx) => {
        const tickId = tickFeature.getId();
        if (!tickId) return;
        
        // 获取锚点坐标
        const anchorX = tickFeature.get('anchor_x');
        const anchorY = tickFeature.get('anchor_y');
        if (anchorX == null || anchorY == null) return;
        
        // 获取其他属性
        const srcLayer = tickFeature.get('src_layer');
        const srcId = tickFeature.get('src_id');
        const scale = tickFeature.get('scale');
        const index = tickFeature.get('index') || 0;
        const isOnLand = tickFeature.get('is_on_land');
        
        // 🎯 根据显示序号循环选择图标（确保显示的图标依次循环）
        const iconIndex = displayCounter % iconCount;
        const iconPath = RESTRICT_BOUNDARY_ICONS[iconIndex];
        
        // 创建图标 feature
        const iconFeatureId = `restrictBoundaryIcon_${srcLayer}_${srcId}_${index}`;
        const iconFeature = new ol.Feature({
            geometry: new ol.geom.Point([anchorX, anchorY]),
            id: iconFeatureId,
            src_layer: srcLayer,
            src_id: srcId,
            scale: scale,
            index: index,
            display_index: displayCounter, // ✅ 显示序号，用于循环图标
            icon_path: iconPath,
            is_on_land: isOnLand, // 复用陆地检测结果
            tick_feature_id: tickId,
            gen_ts: Date.now()
        });
        
        iconFeature.setId(iconFeatureId);
        allIconFeatures.push(iconFeature);
        restrictBoundaryIconCache.set(tickId, iconFeatureId);
        
        // 显示计数器递增
        displayCounter++;
    });
    
    // 🚀 批量添加所有图标，只触发一次渲染
    if (allIconFeatures.length > 0) {
        restrictBoundaryIconVectorSource.addFeatures(allIconFeatures);
        
        // 统计每个图标的使用次数
        const iconStats = {};
        RESTRICT_BOUNDARY_ICONS.forEach((iconPath, idx) => {
            iconStats[`图标${idx + 1}`] = 0;
        });
        allIconFeatures.forEach(f => {
            const iconPath = f.get('icon_path');
            const idx = RESTRICT_BOUNDARY_ICONS.indexOf(iconPath);
            if (idx >= 0) {
                iconStats[`图标${idx + 1}`]++;
            }
        });
        
       
    } 
}

// ==================== RestrictBoundaryIconLayer 系统结束 ====================

// ==================== PointIconReplacementLayer 专用系统（点图标替换） ====================
// 目标：将指定的点图层直接替换为固定的图标显示
// 
// 核心特性：
// 1. 统一管理：配置哪些点图层需要替换图标
// 2. 图标映射：每个点类型对应一个图标
// 3. 缩放自适应：地图缩放时图标大小动态调整
// 4. 独立图层：与原始点图层分离，可单独控制显示/隐藏
// 5. 去重机制：使用 declutter 避免图标重叠
//
// 工作流程：
// 1. 瓦片加载时：收集需要替换的点要素
// 2. 创建图标：在点位置创建图标 feature
// 3. 渲染：根据 zoom 动态调整图标大小
// 4. 原始图层：可选择隐藏原始点图层

// 开关与默认配置
const POINT_ICON_REPLACEMENT_ENABLED = true; // 主开关
const POINT_ICON_REPLACEMENT_LAYER_ID = 'point_icon_replacement_layer';

// 点图标替换配置：定义哪些点图层需要替换，以及替换成什么图标
// 🎯 优先级说明：zIndex 越高，显示越靠上；重合时高优先级遮挡低优先级
const POINT_ICON_REPLACEMENT_CONFIG = [
    // 🔥 已禁用 obstrn 图标替换（避免在 sistaw 删除后仍渲染障碍物图标）
    // {
    //     srcLayerId: 'obstrn_merged',     // 障碍物图层ID（不带比例尺后缀）
    //     iconPath: 'legend_out/wrecks/sistaw.png',  // 使用 sistaw 图标
    //     pointType: 'obstrn',             // 点类型标识
    //     // 🎯 属性过滤器：只有满足这些条件的点才会被替换（可选）
    //     propertyFilter: null,  // 不过滤，显示所有障碍物
    //     // 缩放级别对应的图标大小
    //     scaleByZoom: {
    //         8: 0.25,
    //         9: 0.3,
    //         10: 0.35,
    //         11: 0.4,
    //         12: 0.5,
    //         13: 0.6,
    //         14: 0.7,
    //         15: 0.8,
    //         default: 0.9  // zoom >= 16
    //     },
    //     minZoom: 8,  // 最小显示 zoom
    //     zIndex: 10000,  // 🔥 最低优先级（在所有点图标中最底层）
    //     allowOverlap: true,  // 🔥 允许重叠，不使用 declutter
    //     idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    // },
    {
        srcLayerId: 'uwtroc_merged',     // 水下岩石图层ID（不带比例尺后缀）
        iconPath: 'legend_out/wrecks/uwtroc.png',  // 水下岩石图标路径
        pointType: 'uwtroc',             // 点类型标识
        // 🎯 属性过滤器：只有满足这些条件的点才会被替换（可选）
        propertyFilter: null,  // 不过滤，显示所有水下岩石
        // 缩放级别对应的图标大小
        scaleByZoom: {
            8: 0.3,
            9: 0.35,
            10: 0.4,
            11: 0.5,
            12: 0.6,
            13: 0.7,
            14: 0.8,
            15: 0.9,
            default: 1.0  // zoom >= 16
        },
        minZoom: 8,  // 最小显示 zoom
        zIndex: 50000,  // 中等优先级（介于障碍物和沉船之间）
        allowOverlap: true,  // 允许重叠
        iconColor: '#334353',  // 🎨 图标染色（深灰蓝色）
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    },
    {
        srcLayerId: 'wrecks_merged',     // 沉船图层ID（不带比例尺后缀）
        iconPath: 'legend_out/wrecks/wrecks.png',  // 沉船图标路径
        pointType: 'wrecks',             // 点类型标识
        // 🎯 属性过滤器：只有满足这些条件的点才会被替换（可选）
        propertyFilter: null,  // 不过滤，显示所有沉船
        // 缩放级别对应的图标大小
        scaleByZoom: {
            8: 0.3,
            9: 0.35,
            10: 0.4,
            11: 0.5,
            12: 0.6,
            13: 0.7,
            14: 0.8,
            15: 0.9,
            default: 1.0  // zoom >= 16
        },
        minZoom: 8,  // 最小显示 zoom
        zIndex: 90000,  // 较高的优先级
        allowOverlap: false,  // 使用 declutter 防止重叠
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    },
    {
        srcLayerId: 'lndare_merged',     // 陆地区域点图层ID（不带比例尺后缀）
        iconPath: 'legend_out/wrecks/wrecks.png',  // 使用沉船图标
        pointType: 'lndare',             // 点类型标识
        // 🎯 属性过滤器：只有满足这些条件的点才会被替换（可选）
        propertyFilter: null,  // 不过滤，显示所有陆地点
        // 缩放级别对应的图标大小
        scaleByZoom: {
            8: 0.3,
            9: 0.35,
            10: 0.4,
            11: 0.5,
            12: 0.6,
            13: 0.7,
            14: 0.8,
            15: 0.9,
            default: 1.0  // zoom >= 16
        },
        minZoom: 8,  // 最小显示 zoom
        zIndex: 5000,  // 🔥 最低优先级（在所有点图标中最底层）
        allowOverlap: true,  // 允许重叠
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    }
    // 🔥 已注释障碍物点图标替换（用户要求暂时禁用）
    // {
    //     srcLayerId: 'obstrn_merged',     // 障碍物点图层ID（不带比例尺后缀）
    //     iconPath: 'legend_out/wrecks/obstacle.png',  // 障碍物图标
    //     pointType: 'obstrn',             // 点类型标识
    //     // 🎯 属性过滤器：只有满足这些条件的点才会被替换（可选）
    //     propertyFilter: null,  // 不过滤，显示所有障碍物点
    //     // 缩放级别对应的图标大小
    //     scaleByZoom: {
    //         8: 0.35,
    //         9: 0.4,
    //         10: 0.45,
    //         11: 0.5,
    //         12: 0.6,
    //         13: 0.7,
    //         14: 0.8,
    //         15: 0.9,
    //         default: 1.0  // zoom >= 16
    //     },
    //     minZoom: 8,  // 最小显示 zoom
    //     zIndex: 70000,  // 中等优先级
    //     allowOverlap: true,  // 允许重叠
    //     idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    // }
    // 可以添加更多点类型：
    // {
    //     srcLayerId: 'lights_merged',
    //     iconPath: 'legend_out/lights/lights.png',
    //     pointType: 'lights',
    //     scaleByZoom: { ... },
    //     zIndex: 50000,
    //     allowOverlap: false,
    //     ...
    // }
];

// 内部存储
let pointIconReplacementVectorSource = null;
let pointIconReplacementVectorLayer = null;
const pointIconReplacementIndex = new Map(); // key = `${srcLayerId}|${scale}|${srcId}`, value = iconFeatureId

// 创建或获取点图标替换图层
function createOrGetPointIconReplacementLayer() {
    if (pointIconReplacementVectorLayer && pointIconReplacementVectorSource) {
        return pointIconReplacementVectorLayer;
    }
    
    pointIconReplacementVectorSource = new ol.source.Vector({ features: [] });
    pointIconReplacementVectorLayer = new ol.layer.Vector({
        source: pointIconReplacementVectorSource,
        style: function(feature, resolution) {
            const view = map ? map.getView() : null;
            if (!view) return null;
            
            const z = Math.round(view.getZoom());
            // 🔥 zoom级别过滤：所有点图标替换都只在zoom >= 10时显示
            if (z < 10) return null;
            
            const minZoom = feature.get('min_zoom') || 0;
            
            // zoom 检查
            if (z < minZoom) return null;
            
            // 获取图标路径和缩放配置
            const iconPath = feature.get('icon_path');
            if (!iconPath) return null;
            
            const scaleByZoom = feature.get('scale_by_zoom') || {};
            
            // 根据当前 zoom 获取对应的缩放比例
            let scale = scaleByZoom[z] || scaleByZoom.default || 0.5;
            
            // 🔥 从 feature 读取自定义 zIndex（来自配置）
            const customZIndex = feature.get('custom_zIndex') || 90000;
            
            // 🔥 约束：点图标替换图层的 zIndex 上限为 150000，确保不会覆盖灯标（lights 的 zIndex 是 200000+）
            const constrainedZIndex = Math.min(customZIndex, 150000);
            
            // 🎨 从 feature 读取图标染色配置
            const iconColor = feature.get('icon_color') || null;
            
            // 构建 Icon 配置
            const iconConfig = {
                src: iconPath,
                scale: scale,
                anchor: [0.5, 0.5],
                anchorXUnits: 'fraction',
                anchorYUnits: 'fraction',
                opacity: 1.0
            };
            
            // 如果配置了颜色，添加 color 属性进行染色
            if (iconColor) {
                iconConfig.color = iconColor;
            }
            
            return new ol.style.Style({
                image: new ol.style.Icon(iconConfig),
                zIndex: constrainedZIndex // 🔥 使用约束后的 zIndex，确保不覆盖灯标
            });
        },
        visible: true,
        zIndex: 90000, // 🔥 图层级别的 zIndex
        declutter: false, // 🔥 关闭 declutter，允许图标重叠（优先级高的遮挡低的）
        updateWhileAnimating: true,
        updateWhileInteracting: true
    });
    
    pointIconReplacementVectorLayer.set('id', POINT_ICON_REPLACEMENT_LAYER_ID);
    pointIconReplacementVectorLayer.set('layerName', '点图标替换层');
    return pointIconReplacementVectorLayer;
}

// 从点要素生成或更新图标（幂等操作）
function upsertPointIconFromFeature(srcLayerId, feature, scale) {
    if (!POINT_ICON_REPLACEMENT_ENABLED) return;
    
    // 如果开关关闭，只处理1210011比例尺
    if (!INCLUDE_OTHER_SCALES_IN_SPECIAL_LAYERS && scale !== '1210011') return;
    
    try {
        const geometry = feature.getGeometry();
        if (!geometry) return;
        const type = geometry.getType();
        if (type !== 'Point') return; // 只处理点
        
        const props = feature.getProperties ? (feature.getProperties() || {}) : {};
        
        // 查找配置
        const baseLayerId = srcLayerId.replace(/_\d+$/, ''); // 去掉比例尺后缀
        const config = POINT_ICON_REPLACEMENT_CONFIG.find(c => c.srcLayerId === baseLayerId);
        if (!config) return; // 该点图层未配置图标替换
        
        // 🎯 属性过滤：如果配置了 propertyFilter，检查点是否满足条件
        if (config.propertyFilter) {
            let passFilter = true;
            for (const [key, allowedValues] of Object.entries(config.propertyFilter)) {
                const propValue = props[key] || props[key.toLowerCase()] || props[key.toUpperCase()];
                if (propValue === undefined || propValue === null) {
                    passFilter = false;
                    break;
                }
                // 支持数组形式的允许值
                if (Array.isArray(allowedValues)) {
                    if (!allowedValues.includes(propValue)) {
                        passFilter = false;
                        break;
                    }
                } else {
                    // 单个值比较
                    if (propValue !== allowedValues) {
                        passFilter = false;
                        break;
                    }
                }
            }
            if (!passFilter) {
                return; // 不满足过滤条件，跳过
            }
        }
        
        // 获取唯一ID
        const srcId = getStableSourceId(props, config.idFields, geometry.getCoordinates());
        if (!srcId) return;
        
        // 唯一键包含比例尺
        const key = `${srcLayerId}|${scale}|${srcId}`;
        
        // 检查是否已存在
        if (pointIconReplacementIndex.has(key)) {
            return; // 已经创建过，跳过
        }
        
        // 获取点坐标
        const coord = geometry.getCoordinates();
        
        // 创建图标 feature
        const iconFeatureId = `pointIcon_${srcLayerId}_${scale}_${srcId}`;
        const iconFeature = new ol.Feature({
            geometry: new ol.geom.Point(coord),
            id: iconFeatureId,
            src_layer: srcLayerId,
            src_id: srcId,
            scale: scale,
            point_type: config.pointType,
            icon_path: config.iconPath,
            scale_by_zoom: config.scaleByZoom,
            min_zoom: config.minZoom,
            custom_zIndex: config.zIndex || 90000,  // 🔥 从配置读取自定义 zIndex
            allow_overlap: config.allowOverlap !== undefined ? config.allowOverlap : false,  // 🔥 是否允许重叠
            icon_color: config.iconColor || null,  // 🎨 图标染色配置
            gen_ts: Date.now()
        });
        
        iconFeature.setId(iconFeatureId);
        pointIconReplacementVectorSource.addFeature(iconFeature);
        pointIconReplacementIndex.set(key, iconFeatureId);
        
    } catch (e) {
        console.warn('[PointIconReplacement] 生成图标失败:', e);
    }
}

// 批量生成点图标
function batchGeneratePointIcons(srcLayerId, features, scale) {
    if (!POINT_ICON_REPLACEMENT_ENABLED || !features || !features.length) return;
    
    // 如果开关关闭，只处理1210011比例尺
    if (!INCLUDE_OTHER_SCALES_IN_SPECIAL_LAYERS && scale !== '1210011') {
        //console.log(`⏭️ 跳过点图标生成: ${srcLayerId} (比例尺:${scale}) - 开关已关闭，仅处理1210011`);
        return;
    }
    
    // 查找配置
    const baseLayerId = srcLayerId.replace(/_\d+$/, '');
    const config = POINT_ICON_REPLACEMENT_CONFIG.find(c => c.srcLayerId === baseLayerId);
    if (!config) return;
        
    let successCount = 0;
    let pointCount = 0;
    let filteredCount = 0;
    let nonPointCount = 0;
    
    // 采样：记录前几个点的属性，用于调试
    const sampleSize = 3;
    const samples = [];
    
    for (let i = 0; i < features.length; i++) {
        const feature = features[i];
        const geometry = feature.getGeometry();
        if (!geometry) continue;
        
        const type = geometry.getType();
        if (type !== 'Point') {
            nonPointCount++;
            continue;
        }
        
        pointCount++;
        
        // 采样：记录前几个点的属性
        if (samples.length < sampleSize) {
            const props = feature.getProperties ? (feature.getProperties() || {}) : {};
            samples.push({
                index: i,
                type: type,
                props: props
            });
        }
        
        const prevSize = pointIconReplacementIndex.size;
        upsertPointIconFromFeature(srcLayerId, feature, scale);
        if (pointIconReplacementIndex.size > prevSize) {
            successCount++;
        } else if (pointCount > 0) {
            filteredCount++;
        }
    }
 
}

// ==================== PointIconReplacementLayer 系统结束 ====================

// ==================== LightsLayerGroup 专用系统（灯光图层组统一管理） ====================
// 目标：统一管理所有灯光相关的图层（灯头、灯体、灯光三个部分）
// 
// 核心特性：
// 1. 图层组管理：将灯光相关的所有图层作为一个组统一管理
// 2. 统一控制：一个开关控制所有灯光图层的显示/隐藏
// 3. 多比例尺支持：自动识别所有比例尺的灯光图层
// 4. 状态同步：保持所有灯光图层的显示状态同步
//
// 管理的图层包括：
// - lights_merged (所有比例尺的灯光图层)
// - 可能包含灯头、灯体、灯光等子类型

// 开关与默认配置
const LIGHTS_LAYER_GROUP_ENABLED = true; // 主开关
const LIGHTS_LAYER_GROUP_ID = 'lights_layer_group';

// 灯光图层识别配置
const LIGHTS_LAYER_PATTERNS = [
    'lights_merged',     // 灯光图层基础名称
    'bcnspp_merged',     // 特殊用途标图层
    // 可以添加更多相关图层模式
];

// 灯光图层组状态
const lightsLayerGroupState = {
    visible: true,              // 当前显示状态
    managedLayerIds: [],       // 管理的图层 ID 列表
    initialized: false         // 是否已初始化
};

// 检查图层是否属于灯光图层组
function isLightsLayer(layerId) {
    if (!layerId) return false;
    
    // 检查是否匹配任何灯光图层模式
    for (const pattern of LIGHTS_LAYER_PATTERNS) {
        // 去掉比例尺后缀后检查
        const baseLayerId = layerId.replace(/_\d+$/, '');
        if (baseLayerId === pattern) {
            return true;
        }
        // 也检查完整 ID（可能包含比例尺）
        if (layerId.includes(pattern)) {
            return true;
        }
    }
    
    return false;
}

// 初始化灯光图层组（收集所有灯光相关图层）
function initializeLightsLayerGroup() {
    if (!LIGHTS_LAYER_GROUP_ENABLED || !map) return;
    if (lightsLayerGroupState.initialized) return;
    
    
    // 收集所有灯光图层
    const managedLayers = [];
    
    map.getLayers().forEach(layer => {
        const layerId = layer.get('id');
        if (isLightsLayer(layerId)) {
            managedLayers.push({
                id: layerId,
                layer: layer,
                name: layer.get('layerName') || layerId
            });
        }
    });
    
    lightsLayerGroupState.managedLayerIds = managedLayers.map(l => l.id);
    lightsLayerGroupState.initialized = true;
    

}

// 设置灯光图层组的可见性
function setLightsLayerGroupVisible(visible) {
    if (!LIGHTS_LAYER_GROUP_ENABLED || !map) return;
    
    // 确保已初始化
    if (!lightsLayerGroupState.initialized) {
        initializeLightsLayerGroup();
    }
        
    let changedCount = 0;
    
    map.getLayers().forEach(layer => {
        const layerId = layer.get('id');
        if (isLightsLayer(layerId)) {
            if (layer.getVisible() !== visible) {
                layer.setVisible(visible);
                changedCount++;
            }
        }
    });
    
    lightsLayerGroupState.visible = visible;
    
}

// 获取灯光图层组的可见性状态
function getLightsLayerGroupVisible() {
    if (!LIGHTS_LAYER_GROUP_ENABLED || !map) return true;
    
    // 确保已初始化
    if (!lightsLayerGroupState.initialized) {
        initializeLightsLayerGroup();
    }
    
    // 检查所有灯光图层，如果任何一个可见，则认为组是可见的
    let anyVisible = false;
    
    map.getLayers().forEach(layer => {
        const layerId = layer.get('id');
        if (isLightsLayer(layerId) && layer.getVisible()) {
            anyVisible = true;
        }
    });
    
    lightsLayerGroupState.visible = anyVisible;
    return anyVisible;
}

// 切换灯光图层组的可见性
function toggleLightsLayerGroup() {
    const currentVisible = getLightsLayerGroupVisible();
    setLightsLayerGroupVisible(!currentVisible);
}

// ==================== LightsLayerGroup 系统结束 ====================

// ==================== SymbolLayer 专用系统（区域中心图标） ====================
// 目标：为区域类要素（警戒区、限制区等）生成中心图标点，独立管理渲染

// 开关与默认配置
const SYMBOL_SYSTEM_ENABLED = true; // 主开关
const SYMBOL_LAYER_ID = 'symbol_layer';

// 可扩展：支持多种区域类型的图标配置
const SYMBOL_SOURCE_LAYERS = [
    {
        srcLayerId: 'prcare_merged',
        symbolType: 'precautionary_area',
        style: 'legend_out/prcare/prcare.png',
        iconScale: 0.8, // 图标缩放比例
        // 唯一ID字段优先级
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    },
    {
        srcLayerId: 'achare_merged',
        symbolType: 'anchorage_area',
        style: 'legend_out/achare/Main_anchor_marker（ACHARE）.png',
        iconScale: 0.8, // 图标缩放比例
        // 唯一ID字段优先级
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    },
    {
        srcLayerId: 'obstrn_merged',
        symbolType: 'fishing_area',
        style: 'legend_out/fish/fish.png',
        iconScale: 0.8, // 图标缩放比例
        // 类别过滤：只处理 CATOBS=5（渔区/鱼礁区）
        categoryField: 'CATOBS',
        categoryValue: 5,
        // 面积过滤：小于此阈值时不显示图标（平方米，可选）
        minAreaSqMeters: 50000, // 5万平方米约等于 0.05平方公里
        // 唯一ID字段优先级
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    },
    {
        srcLayerId: 'obstrn_merged',
        symbolType: 'obstacle_area',
        style: 'legend_out/wrecks/obstacle.png',
        iconScale: 0.8, // 图标缩放比例
        // 类别过滤：排除 CATOBS=5（渔区），处理其他所有障碍物面
        categoryField: 'CATOBS',
        excludeValue: 5, // 排除渔区
        // 面积过滤：小于此阈值时不显示图标（平方米，可选）
        minAreaSqMeters: 10000, // 1万平方米约等于 0.01平方公里
        // 唯一ID字段优先级
        idFields: ['feat_id', 'globalid', 'GLOBALID', 'id', 'ID', 'RCID', 'rcid', 'FID', 'fid', 'OBJNAM', 'objnam']
    }
    // 后续可添加更多区域类型：
    // {
    //     srcLayerId: 'resare_merged',
    //     symbolType: 'alert_zone',
    //     style: 'legend_out/prcare/prcare.png',
    //     iconScale: 0.8,
    //     idFields: [...]
    // }
];

// 内部存储：去重与增量更新（key = `${srcLayerId}|${scale}|${srcId}`）
const symbolIndex = new Map();
let symbolVectorSource = null;
let symbolVectorLayer = null;

// 创建或获取符号图层
function createOrGetSymbolLayer() {
    if (symbolVectorLayer && symbolVectorSource) return symbolVectorLayer;
    
    symbolVectorSource = new ol.source.Vector({ features: [] });
    symbolVectorLayer = new ol.layer.Vector({
        source: symbolVectorSource,
        style: function(feature, resolution) {
            // 🔥 zoom级别过滤：只在zoom >= 10时显示
            const view = map ? map.getView() : null;
            if (!view) return null;
            const currentZoom = Math.round(view.getZoom());
            if (currentZoom < 10) return null; // zoom < 10 不显示
            
            const stylePath = feature.get('style');
            const iconScale = feature.get('icon_scale') || 0.8;
            
            // 根据分辨率动态调整图标大小
            const scale = resolution < 50 ? iconScale * 1.2 : 
                         resolution < 200 ? iconScale : 
                         iconScale * 0.8;
            
            return new ol.style.Style({
                image: new ol.style.Icon({
                    src: stylePath,
                    scale: scale,
                    anchor: [0.5, 0.5],
                    anchorXUnits: 'fraction',
                    anchorYUnits: 'fraction'
                }),
                zIndex: 60000
            });
        },
        visible: true,
        zIndex: 60000,
        declutter: true // 防止图标重叠
    });
    
    symbolVectorLayer.set('id', SYMBOL_LAYER_ID);
    symbolVectorLayer.set('layerName', '区域符号图标层');
    return symbolVectorLayer;
}

// 从面要素生成或更新符号点（幂等操作）
function upsertSymbolFromPolygonFeature(srcLayerId, feature, scale) {
    if (!SYMBOL_SYSTEM_ENABLED) return;
    
    // 如果开关关闭，只处理1210011比例尺
    if (!INCLUDE_OTHER_SCALES_IN_SPECIAL_LAYERS && scale !== '1210011') return;
    
    try {
        const geometry = feature.getGeometry();
        if (!geometry) return;
        const type = geometry.getType();
        if (type !== 'Polygon' && type !== 'MultiPolygon') return;

        const props = feature.getProperties ? (feature.getProperties() || {}) : {};
        
        // 🔥 支持同一图层多个配置：使用 filter 找到所有匹配的配置
        const layerConfigs = SYMBOL_SOURCE_LAYERS.filter(c => c.srcLayerId === srcLayerId);
        if (layerConfigs.length === 0) return; // 该图层未配置符号
        
        // 遍历所有配置，找到第一个满足条件的配置
        let layerCfg = null;
        for (const cfg of layerConfigs) {
            // 🔍 类别过滤：如果配置了 categoryField，则必须匹配 categoryValue 或排除 excludeValue
            if (cfg.categoryField) {
                const categoryVal = props[cfg.categoryField] || props[cfg.categoryField.toLowerCase()];
                
                // 如果配置了 excludeValue，检查是否需要排除
                if (cfg.excludeValue !== undefined && categoryVal == cfg.excludeValue) {
                    continue; // 类别需排除，尝试下一个配置
                }
                
                // 如果配置了 categoryValue，必须精确匹配
                if (cfg.categoryValue !== undefined && categoryVal != cfg.categoryValue) {
                    continue; // 类别不匹配，尝试下一个配置
                }
            }
            
            // 找到第一个满足条件的配置
            layerCfg = cfg;
            break;
        }
        
        // 如果没有配置满足条件，跳过
        if (!layerCfg) return;

        // 📐 面积过滤：如果配置了 minAreaSqMeters，则过滤小面积要素
        if (layerCfg.minAreaSqMeters) {
            const areaSqMeters = geometry.getArea ? geometry.getArea() : 0;
            if (areaSqMeters < layerCfg.minAreaSqMeters) {
                return; // 面积太小，跳过符号生成
            }
        }

        // 计算稳定中心点（使用与 ArrowLayer 相同的算法）
        const center3857 = computeStableInteriorPoint3857(geometry);
        if (!center3857) return;
        
        const lonlat = ol.proj.toLonLat(center3857);
        const srcId = getStableSourceId(props, layerCfg.idFields, lonlat);
        if (!srcId) return;

        // 唯一键包含比例尺，避免不同比例尺的相同面互相覆盖
        const key = `${srcLayerId}|${scale}|${srcId}`;
        const version = tryGetProp(props, ['version', 'etag', 'updated_at', 'source_ts']) || null;

        // 幂等：版本一致则跳过
        const existing = symbolIndex.get(key);
        if (existing && existing.version === version) return;

        // 组装符号属性
        const symbolProps = {
            id: `symbol_${srcLayerId}_${scale}_${srcId}`,
            src_layer: srcLayerId,
            src_id: srcId,
            scale: scale,  // 记录来自哪个比例尺
            lon: lonlat[0],
            lat: lonlat[1],
            symbol_type: layerCfg.symbolType,
            style: layerCfg.style,
            icon_scale: layerCfg.iconScale,
            owner: tryGetProp(props, ['owner', 'OWNER', 'name', 'NAME', 'OBJNAM', 'objnam']),
            source_ts: tryGetProp(props, ['updated_at', 'source_ts']) || null,
            gen_ts: new Date().toISOString(),
            version: version,
            meta: {}
        };

        const symbolFeature = new ol.Feature({
            geometry: new ol.geom.Point(center3857),
            ...symbolProps
        });

        if (!symbolVectorSource) createOrGetSymbolLayer();

        // 如果已存在，先移除旧的
        if (existing && existing.feature) {
            symbolVectorSource.removeFeature(existing.feature);
        }
        
        symbolVectorSource.addFeature(symbolFeature);
        symbolIndex.set(key, { feature: symbolFeature, version: version });
        

    } catch (e) {
        // 静默失败，避免打断渲染
        console.warn('符号生成失败:', e);
    }
}

// 删除符号点
function removeSymbolBySourceId(srcLayerId, scale, srcId) {
    const key = `${srcLayerId}|${scale}|${srcId}`;
    const rec = symbolIndex.get(key);
    if (!rec) return;
    
    try { 
        if (rec.feature && symbolVectorSource) {
            symbolVectorSource.removeFeature(rec.feature); 
        }
    } catch (e) {
        console.warn('移除符号失败:', e);
    }
    symbolIndex.delete(key);
}

// 批量生成符号（用于初始化）
function batchGenerateSymbols(srcLayerId, features, scale) {
    if (!SYMBOL_SYSTEM_ENABLED || !features || !features.length) return;
    
    // 如果开关关闭，只处理1210011比例尺
    if (!INCLUDE_OTHER_SCALES_IN_SPECIAL_LAYERS && scale !== '1210011') {
        return;
    }
    
    // 检查该图层是否配置了符号
    const layerCfg = SYMBOL_SOURCE_LAYERS.find(c => c.srcLayerId === srcLayerId);
    if (!layerCfg) return;
    
    let successCount = 0;
    
    for (let i = 0; i < features.length; i++) {
        try {
            upsertSymbolFromPolygonFeature(srcLayerId, features[i], scale);
            successCount++;
        } catch (e) {
            // 继续处理其他要素
        }
    }
    
}

// ==================== SymbolLayer 系统结束 ====================

//（城市显示规则）
// - zoom ≤ 4: 只显示北京
// - zoom 5-6: 显示所有城市（包括北京）
// - zoom ≥ 7: 显示除北京外的所有城市
const citiesData = [
    { name: '北京', lon: 116.3, lat: 39.9, remark: '首都北京', isCapital: true }, // 🎯 特殊标记：首都（东经116.3°，北纬39.9°）
    { name: '营口', lon:  121.1658, lat: 40.9372, remark: '营口港区' },
    { name: '锦州', lon:  120.9155, lat: 40.8187, remark: '锦州港区' },
    { name: '秦皇岛', lon: 119.60, lat: 39.93, remark: '秦皇岛港区' },
    { name: '京唐', lon: 119.01, lat: 39.21, remark: '京唐港区' },
    { name: '天津', lon: 117.70, lat: 38.95, remark: '天津港区' },
    { name: '黄骅', lon: 117.83, lat: 38.30, remark: '黄骅港区' },
    { name: '东营', lon: 118.9370, lat: 38.0485, remark: '东营港区' },
    { name: '潍坊', lon: 119.10, lat: 37.20, remark: '潍坊港区' },
    { name: '莱州', lon: 119.93, lat: 37.18, remark: '莱州港区' },
    { name: '龙口', lon: 120.32, lat: 37.65, remark: '龙口港区' },
    { name: '蓬莱', lon: 120.75, lat: 37.82, remark: '蓬莱港区' },
    { name: '烟台', lon: 121.40, lat: 37.55, remark: '烟台港区' },
    { name: '威海', lon: 122.12, lat: 37.50, remark: '威海港区' },
    { name: '龙眼', lon: 122.57, lat: 37.40, remark: '龙眼港区' },
    { name: '石岛', lon: 122.42, lat: 36.88, remark: '石岛港区' },
    { name: '海阳', lon: 121.17, lat: 36.69, remark: '海阳港区' },
    { name: '青岛', lon: 120.4085, lat: 36.0759, remark: '青岛市区' }, // 120°24′30.7″E, 36°4′33.4″N
    { name: '丹东', lon: 124.37, lat: 39.87, remark: '丹东港区' },
    { name: '大连', lon: 121.6283, lat: 38.9182, remark: '大连市区' } // 121°37′41.9″E, 38°55′5.4″N
];

//（只在zoom 8-10显示）
const islandsData = [
    { name: '菊花岛', lon: 120.83, lat: 40.50, remark: '辽宁兴城' },
    { name: '小清河口', lon: 119.15, lat: 37.33, remark: '小清河口附近' },
    { name: '桑岛', lon: 120.48, lat: 37.70, remark: '龙口市' },
    { name: '北隍城岛', lon: 120.91, lat: 38.38, remark: '长岛北部' },
    { name: '小钦岛', lon: 120.85, lat: 38.32, remark: '长岛列岛' },
    { name: '高山岛', lon: 120.90, lat: 38.17, remark: '长山列岛' },
    { name: '猴矶岛', lon: 120.83, lat: 38.12, remark: '长山列岛' },
    { name: '小竹么岛', lon: 120.78, lat: 38.03, remark: '长山列岛' },
    { name: '车由岛', lon: 120.88, lat: 37.95, remark: '长山列岛' },
    { name: '庙岛', lon: 120.68, lat: 37.93, remark: '长岛县' },
    { name: '湖平岛', lon: 122.28, lat: 39.22, remark: '大连附近' },
    { name: '蛇岛', lon: 121.03, lat: 38.95, remark: '大连旅顺' },
    { name: '海猫岛', lon: 122.060488, lat: 39.098515, remark: '大连附近' },
    { name: '西大坨子', lon: 122.288333, lat: 39.276976, remark: '大连附近' },
    { name: '鹿岛', lon: 122.72, lat: 39.05, remark: '大连庄河' },
    { name: '老偏岛', lon: 121.42, lat: 38.08, remark: '大连附近' },
    { name: '大三山岛', lon: 121.82, lat: 38.87, remark: '大连湾口' },
    { name: '广鹿岛', lon: 122.37, lat: 39.17, remark: '长海县' },
    { name: '平岛', lon: 122.163485, lat: 39.206075, remark: '大连金州' },
    { name: '格仙岛', lon: 122.58, lat: 39.22, remark: '长海县' },
    { name: '塞里岛', lon: 122.67, lat: 39.22, remark: '长海县' },
    { name: '巴蛸岛', lon: 122.75, lat: 39.18, remark: '长海县' },
    { name: '獐子岛', lon: 122.73, lat: 39.02, remark: '长海县' },
    { name: '褡裢岛', lon: 122.78, lat: 39.08, remark: '长海县' },
    { name: '乌蟒岛', lon: 122.83, lat: 39.10, remark: '长海县' },
    { name: '小王家岛', lon: 123.02, lat: 39.33, remark: '庄河市' },
    { name: '大王家岛', lon: 123.08, lat: 39.43, remark: '庄河市' },
    { name: '海洋岛', lon: 123.17, lat: 39.05, remark: '长海县' },
    { name: '大鹿岛', lon: 123.72, lat: 39.75, remark: '东港市' },
    { name: '绸缎岛', lon: 124.28, lat: 39.78, remark: '丹东港外' },
    { name: '身弥岛', lon: 125.12, lat: 39.47, remark: '朝鲜湾' },
    { name: '席岛', lon: 124.67, lat: 39.72, remark: '朝鲜湾' },
    { name: '椒岛', lon: 124.75, lat: 39.68, remark: '朝鲜湾' },
    { name: '豆卵岛', lon: 124.92, lat: 39.67, remark: '朝鲜湾' },
    { name: '千里岩', lon: 121.37, lat: 36.25, remark: '黄海中部' },
    { name: '朝连岛', lon: 120.87, lat: 35.90, remark: '青岛外海' },
    { name: '马儿岛', lon: 120.92, lat: 36.12, remark: '青岛外海' },
    { name: '斋堂岛', lon: 119.98, lat: 35.62, remark: '青岛琅琊台' },
    { name: '灵山岛', lon: 120.17, lat: 35.77, remark: '青岛胶南' }
];

 // 底图图层配置（1210011比例尺）
 const layerConfigurations = [
     { id: 'achare_merged', name: '锚地 (Anchorage Area)', color: '#AB6192' },
     //{ id: 'achbrt_merged', name: '锚地指示灯 (Anchorage Berth)', color: '#FF5733' },
    //{ id: 'admare_merged', name: '行政区域 (Administration Area)', color: '#FFB733' },
    //{ id: 'airare_merged', name: '机场区域 (Airport Area)', color: '#33B7FF' },
    //{ id: 'bcncar_merged', name: '航标 (Beacon Cardinal)其核心功能是通过指示可航水域', color: '#FF8C33' },//，来帮助船舶避开危险。
    //{ id: 'bcnisd_merged', name: '孤立危险标 (Beacon Isolated Danger)', color: '#FF3333' },
    //{ id: 'bcnlat_merged', name: '侧标 (Beacon Lateral)用于标示航道的左侧和右侧边界', color: '#33FFA5' },//
    { id: 'bcnspp_merged', name: '特殊用途浮标 (Special Purpose Beacon)', color: '#33FF57' },
    //{ id: 'berths_merged', name: '泊位 (Berth)', color: '#8B7355' },
    //{ id: 'boycar_merged', name: '方位浮标 (Cardinal Buoy)', color: '#A533FF' },
    { id: 'boyisd_merged', name: '孤立危险浮标 (Buoy Isolated Danger)', color: '#FF5733' },
    //{ id: 'boylat_merged', name: '侧面浮标 (Buoy Lateral)标示航道的左右两侧边界', color: '#33FF8C' },
    { id: 'boysaw_merged', name: '安全水域浮标 (Buoy Safe Water)标示航道中央或周围都是可航水域', color: '#33FFFF' },
    { id: 'boyspp_merged', name: '特殊用途浮标 (Special Purpose Buoy)', color: '#FF33F3' },
    { id: 'bridge_merged', name: '桥梁 (Bridge)', color: '#FF33F3' },
    { id: 'buaare_merged', name: '建筑物区域 (Built-up Area)', color: '#33FFF3' },
    //{ id: 'buisgl_merged', name: '显著建筑物 (Building Single)', color: '#FF8C33' },
    //{ id: 'c_aggr_merged', name: '集合对象 (Aggregation)', color: '#8C33FF' },
    //{ id: 'canals_merged', name: '运河 (Canals)', color: '#8C33FF' },
    { id: 'causwy_merged', name: '堤道 (Causeway)', color: '#33FF8C' },
    //{ id: 'cblare_merged', name: '电缆区域 (Cable Area)', color: '#FFA500' },
    //{ id: 'cblohd_merged', name: '架空缆线 (Cable Overhead)', color: '#FF3333' },
    { id: 'cblsub_merged', name: '水下缆线 (Cable Submarine)', color: '#3333FF' },
    { id: 'coalne_merged', name: '海岸线 (Coastline)', color: '#228B22' },
    { id: 'slcons_merged', name: '海岸线建筑 (Shoreline Construction)建造在海岸线上或紧邻海岸线的永久或者半永久人工结构物', color: '#8B7355' },
    //{ id: 'ctnare_merged', name: '谨慎区域 (Caution Area)', color: '#33FFFF' },
    //{ id: 'ctsare_merged', name: '流量分隔区 (Traffic Separation)', color: '#FFD700' },
    //{ id: 'damcon_merged', name: '大坝 (Dam)', color: '#A533FF' },
    { id: 'depare_merged', name: '水深区 (Depth Area)', color: '#87CEEB' },
    { id: 'depcnt_merged', name: '等深线 (Depth Contour)', color: '#4682B4' },
    //{ id: 'drydoc_merged', name: '干船坞 (Dry Dock)', color: '#A533FF' },
    //{ id: 'dsid_merged', name: '数据集标识 (Dataset Identification)', color: '#C0C0C0' },
    //{ id: 'dykcon_merged', name: '堤坝构筑物 (Dyke Construction)', color: '#8B4513' },
    { id: 'fairwy_merged', name: '航道 (Fairway)', color: '#FFD700' },
    //{ id: 'feryrt_merged', name: '渡轮航线 (Ferry Route)', color: '#FF6347' },
    //{ id: 'fnclne_merged', name: '围栏线 (Fence Line)', color: '#98FB98' },
    //{ id: 'fogsig_merged', name: '雾号 (Fog Signal)', color: '#DDA0DD' },
    //{ id: 'forstc_merged', name: '森林区 (Forest Area)', color: '#50C878' },
    { id: 'fshfac_merged', name: '渔业设施 (Fishing Facility)', color: '#FF7F50' },
    //{ id: 'gatcon_merged', name: '闸门 (Gate)', color: '#A0522D' },
    //{ id: 'harbare_merged', name: '港区 (Harbour Area)', color: '#C0C0C0' },
    { id: 'hrbare_merged', name: '危险区域 (Harbour Area / Hazard Area Base Rock)', color: '#FF6347' },
    //{ id: 'hulkes_merged', name: '废船 (Hulk)', color: '#8B4513' },
    //{ id: 'lakare_merged', name: '湖泊 (Lake)', color: '#87CEFA' },
    { id: 'lights_merged', name: '灯标 (Light)', color: '#FFFF00' },
    { id: 'litves_merged', name: '灯船 (Light Vessel)', color: '#FFD700' },
    { id: 'lndare_merged', name: '陆地区域 (Land Area)', color: '#DFECB6' },
    //{ id: 'lndelv_merged', name: '陆地高程 (Land Elevation)', color: '#DEB887' },//只是零星的几个点
    { id: 'lndmrk_merged', name: '地标 (Landmark)', color: '#FF6347' },//只是零星的几个点
    //{ id: 'lndrgn_merged', name: '陆地区域 (Land Region)', color: '#96D1B1' },//几乎是完全与landarea完全重合的程度
    //{ id: 'locmag_merged', name: '局部磁差 (Local Magnetic)', color: '#DA70D6' },
    //{ id: 'magvar_merged', name: '磁偏角 (Magnetic Variation)', color: '#BA55D3' },
    { id: 'marcul_merged', name: '海洋养殖 (Marine Culture)', color: '#20B2AA' },
    //{ id: 'm_covr_merged', name: '覆盖范围 (Coverage Area)', color: '#F0E68C' },//将整张图覆盖起来的程度
    //{ id: 'm_npub_merged', name: '航海通告 (Notice to Mariners Information)', color: '#FFE4E1' },
    //{ id: 'm_nsys_merged', name: '导航系统 (Navigational System of Marks)', color: '#FFE4B5' },//没有意义的整体覆盖
    //{ id: 'm_qual_merged', name: '测深质量 (Quality of Data)', color: '#FFDAB9' },   //-----------------
    //{ id: 'morfac_merged', name: '形态特征 (Morphology Feature)', color: '#DDA0DD' },//只有一个点
    //{ id: 'navlne_merged', name: '航行线 (Navigation Line)', color: '#FFD700' },
    { id: 'obstrn_merged', name: '障碍物 (Obstruction)', color: '#DC143C' },
    { id: 'ofsplf_merged', name: '海上平台 (Offshore Platform)', color: '#FF8C00' },
    //{ id: 'ospare_merged', name: '海洋保护区 (Offshore Production)', color: '#FF69B4' },
    //{ id: 'pilbop_merged', name: '引航浮标 (Pilot Boarding Place)', color: '#00CED1' },
    //{ id: 'pilpnt_merged', name: '引航站 (Pilot Station)', color: '#48D1CC' },
    { id: 'pipsol_merged', name: '管道海上段 (Pipeline Submarine)', color: '#4682B4' },
    //{ id: 'ponton_merged', name: '浮桥/浮筒 (Pontoon)', color: '#5F9EA0' },
    { id: 'prcare_merged', name: '戒备区 (Precautionary Area)', color: '#98899F' },//空白显示，内填充一个黄色三角形感叹号，周围红色虚线
    //{ id: 'prdare_merged', name: '生产区 (Production Area)', color: '#FF8C00' },
    //{ id: 'pylons_merged', name: '桥塔/桥墩 (Pylon)', color: '#696969' },
    { id: 'radsta_merged', name: '雷达站 (Radar Station)', color: '#FF1493' },
    { id: 'railwy_merged', name: '铁路 (Railway)', color: '#2F4F4F' },
    { id: 'rdosta_merged', name: '雷达站 (Radio Station)', color: '#DA70D6' },
    //{ id: 'rdocal_merged', name: '无线电呼叫区 (Radio Calling)', color: '#FF69B4' },
    { id: 'rectrc_merged', name: '推荐航道 (Recommended Track)', color: '#32CD32' },
    { id: 'resare_merged', name: '限制区 (Restricted Area)', color: '#A396A9' },
    { id: 'roadwy_merged', name: '道路 (Roadway)', color: '#808080' },
    { id: 'rivers_merged', name: '河流 (River)', color: '#4169E1' },
    { id: 'rtpbcn_merged', name: '径向标 (Radar Transponder Beacon / Racon)', color: '#DA70D6' },
    { id: 'sbdare_merged', name: '海底区域 (Seabed Area)', color: '#D2B48C' },
    //{ id: 'seaare_merged', name: '海域 (Sea Area)', color: '#B0E0E6' },
    //{ id: 'siltnk_merged', name: '筒仓/储罐 (Silo Tank)', color: '#A9A9A9' },
    //{ id: 'sistat_merged', name: '信号站 (Signal Station)', color: '#FF00FF' },
    //{ id: 'sistaw_merged', name: '信号站警告 (Signal Station Warning)', color: '#FF1493' },
    //{ id: 'slotop_merged', name: '斜坡地形 (Slope Topography)', color: '#BC8F8F' },
    { id: 'soundg_merged', name: '水深点 (Sounding)', color: '#4682B4' },
    //{ id: 'swpare_merged', name: '扫海区 (Swept Area)', color: '#87CEFA' },
    { id: 'topmar_merged', name: '顶标 (Topmark)', color: '#FFD700' },
    { id: 'tselne_merged', name: '交通分隔线 (Traffic Separation Line)', color: '#E3C7ED' },
    { id: 'tsezne_merged', name: '交通分隔区 (Traffic Separation Zone)', color: '#FF6347' },
    { id: 'ts_feb_merged', name: '交通分隔边界 (Traffic Separation Boundary)', color: '#FF8C00' },
    { id: 'tssbnd_merged', name: '交通分隔方案边界 (TSS Boundary)', color: '#FFA500' },
    { id: 'tsslpt_merged', name: '交通分隔方案线 (TSS Line)', color: '#8F8193' },
    //{ id: 'ts_pad_merged', name: '交通分隔方案填充区 (TSS Padding)', color: '#FFB733' },
    { id: 'istzne_merged', name: '分道通航区 (Inshore Traffic Zone)', color: '#87CEEB' },
    //{ id: 'stslne_merged', name: '交通分隔线 (Separation Line)', color: '#FF8C00' },//船讯网上没有的未知线条
    { id: 'tesare_merged', name: '临时禁航区 (Temporary Exclusion Area)', color: '#FF6347' },
    //{ id: 'tunnel_merged', name: '隧道 (Tunnel)', color: '#708090' },
    { id: 'uwtroc_merged', name: '水下岩石 (Underwater Rock)', color: '#8B4513' },
    //{ id: 'vegatn_merged', name: '植被 (Vegetation)', color: '#228B22' },
    { id: 'wattur_merged', name: '水流湍急区 (Water Turbulence)', color: '#4682B4' },
    { id: 'wrecks_merged', name: '沉船 (Wreck)', color: '#8B0000' },
    { id: 'ctrpnt_merged', name: '控制点 (Control Point)', color: '#FF33F3' },
    { id: 'vessel_trajectory', name: '船舶轨迹 (Vessel Trajectory)', color: '#FF5733' }, // 船舶轨迹图层配置
    { id: 'cities_layer', name: '港口城市 (Port Cities)', color: '#5E4B34' }, // 城市标注图层（zoom ≤ 4只显示北京，zoom 5-6显示全部，zoom ≥ 7不显示北京）
    { id: 'islands_layer', name: '岛屿 (Islands)', color: '#51453E' } // 岛屿标注图层（zoom 8-10）
];

// 非底图图层配置（8000/12000/15000/22000/45000比例尺）
// 仅包含服务器实际存在的非底图数据
const layerConfigurations2 = [
    { id: 'achare_merged', name: '锚地 (Anchorage Area)', color: '#AB6192' },
    { id: 'bcncar_merged', name: '航标 (Beacon Cardinal)', color: '#FF8C33' },
    { id: 'bcnlat_merged', name: '侧标 (Beacon Lateral)', color: '#33FFA5' },
    { id: 'bcnspp_merged', name: '特殊用途浮标 (Special Purpose Beacon)', color: '#33FF57' },
    { id: 'berths_merged', name: '泊位 (Berth)', color: '#8B7355' },
    { id: 'boycar_merged', name: '方位浮标 (Cardinal Buoy)', color: '#A533FF' },
    { id: 'boyisd_merged', name: '孤立危险浮标 (Buoy Isolated Danger)', color: '#FF5733' },
    { id: 'boylat_merged', name: '侧面浮标 (Buoy Lateral)', color: '#33FF8C' },
    { id: 'boyspp_merged', name: '特殊用途浮标 (Special Purpose Buoy)', color: '#FF33F3' },
    { id: 'bridge_merged', name: '桥梁 (Bridge)', color: '#FF33F3' },
    //{ id: 'buaare_merged', name: '建筑物区域 (Built-up Area)', color: '#33FFF3' },
    { id: 'buisgl_merged', name: '显著建筑物 (Building Single)', color: '#FF8C33' },
    { id: 'canals_merged', name: '运河 (Canals)', color: '#8C33FF' },
    { id: 'causwy_merged', name: '堤道 (Causeway)', color: '#33FF8C' },
    { id: 'cblare_merged', name: '电缆区域 (Cable Area)', color: '#FFA500' },
    { id: 'cblsub_merged', name: '水下缆线 (Cable Submarine)', color: '#3333FF' },
    // 非底图不显示海岸线（但服务器上有 coalne 数据，如需要可启用）
    // { id: 'coalne_merged', name: '海岸线 (Coastline)', color: '#228B22' },
    //{ id: 'convyr_merged', name: '传送带 (Conveyor)', color: '#A9A9A9' },
    { id: 'ctnare_merged', name: '谨慎区域 (Caution Area)', color: '#33FFFF' },
    { id: 'damcon_merged', name: '大坝 (Dam)', color: '#A533FF' },
    { id: 'depare_merged', name: '水深区 (Depth Area)', color: '#87CEEB' },
    // 非底图不显示等深线（但服务器上有 depcnt 数据，如需要可启用）
    // { id: 'depcnt_merged', name: '等深线 (Depth Contour)', color: '#4682B4' },
    { id: 'dmpgrd_merged', name: '倾倒场 (Dumping Ground)', color: '#8B8B83' },
    { id: 'drydoc_merged', name: '干船坞 (Dry Dock)', color: '#A533FF' },
    { id: 'dykcon_merged', name: '堤坝构筑物 (Dyke Construction)', color: '#8B4513' },
    { id: 'fairwy_merged', name: '航道 (Fairway)', color: '#FFD700' },
    { id: 'feryrt_merged', name: '渡轮航线 (Ferry Route)', color: '#FF6347' },
    { id: 'flodoc_merged', name: '浮船坞 (Floating Dock)', color: '#8B7355' },
    { id: 'fnclne_merged', name: '围栏线 (Fence Line)', color: '#98FB98' },
    { id: 'fogsig_merged', name: '雾号 (Fog Signal)', color: '#DDA0DD' },
    { id: 'forstc_merged', name: '森林区 (Forest Area)', color: '#50C878' },
    { id: 'fshfac_merged', name: '渔业设施 (Fishing Facility)', color: '#FF7F50' },
    { id: 'gatcon_merged', name: '闸门 (Gate)', color: '#A0522D' },
    { id: 'hrbare_merged', name: '危险区域 (Hazard Area Base Rock)', color: '#FF6347' },
    { id: 'lakare_merged', name: '湖泊 (Lake)', color: '#87CEFA' },
    { id: 'lights_merged', name: '灯标 (Light)', color: '#FFFF00' },
    { id: 'litves_merged', name: '灯船 (Light Vessel)', color: '#FFD700' },
    { id: 'lndare_merged', name: '陆地区域 (Land Area)', color: '#DFECB6' },
    { id: 'lndelv_merged', name: '陆地高程 (Land Elevation)', color: '#DEB887' },
    { id: 'lndmrk_merged', name: '地标 (Landmark)', color: '#FF6347' },
    { id: 'lndrgn_merged', name: '陆地区域 (Land Region)', color: '#96D1B1' },
    { id: 'magvar_merged', name: '磁偏角 (Magnetic Variation)', color: '#BA55D3' },
    { id: 'marcul_merged', name: '海洋养殖 (Marine Culture)', color: '#20B2AA' },
    //{ id: 'm_covr_merged', name: '覆盖范围 (Coverage Area)', color: '#F0E68C' },
    { id: 'm_npub_merged', name: '航海通告 (Notice to Mariners Information)', color: '#FFE4E1' },
    //{ id: 'm_nsys_merged', name: '导航系统 (Navigational System of Marks)', color: '#FFE4B5' },
    //{ id: 'm_qual_merged', name: '测深质量 (Quality of Data)', color: '#FFDAB9' },
    { id: 'morfac_merged', name: '形态特征 (Morphology Feature)', color: '#DDA0DD' },
    { id: 'navlne_merged', name: '航行线 (Navigation Line)', color: '#FFD700' },
    { id: 'obstrn_merged', name: '障碍物 (Obstruction)', color: '#DC143C' },
    { id: 'ofsplf_merged', name: '海上平台 (Offshore Platform)', color: '#FF8C00' },
    { id: 'pilbop_merged', name: '引航浮标 (Pilot Boarding Place)', color: '#00CED1' },
    { id: 'ponton_merged', name: '浮桥/浮筒 (Pontoon)', color: '#5F9EA0' },
    { id: 'prdare_merged', name: '生产区 (Production Area)', color: '#FF8C00' },
    { id: 'pylons_merged', name: '桥塔/桥墩 (Pylon)', color: '#696969' },
    { id: 'radsta_merged', name: '雷达站 (Radar Station)', color: '#FF1493' },
    { id: 'railwy_merged', name: '铁路 (Railway)', color: '#2F4F4F' },
    { id: 'rdocal_merged', name: '无线电呼叫区 (Radio Calling)', color: '#FF69B4' },
    { id: 'rectrc_merged', name: '推荐航道 (Recommended Track)', color: '#32CD32' },
    { id: 'resare_merged', name: '限制区 (Restricted Area)', color: '#A396A9' },
    { id: 'roadwy_merged', name: '道路 (Roadway)', color: '#808080' },
    { id: 'rivers_merged', name: '河流 (River)', color: '#4169E1' },
    { id: 'rtpbcn_merged', name: '径向标 (Radar Transponder Beacon / Racon)', color: '#DA70D6' },
    { id: 'sbdare_merged', name: '海底区域 (Seabed Area)', color: '#D2B48C' },
    { id: 'seaare_merged', name: '海域 (Sea Area)', color: '#B0E0E6' },
    { id: 'sistat_merged', name: '信号站 (Signal Station)', color: '#FF00FF' },
    //{ id: 'sistaw_merged', name: '信号站警告 (Signal Station Warning)', color: '#FF1493' },  // 🔥 已删除 sistaw 显示
    { id: 'slcons_merged', name: '海岸线建筑 (Shoreline Construction)', color: '#8B7355' },
    { id: 'slotop_merged', name: '斜坡地形 (Slope Topography)', color: '#BC8F8F' },
    { id: 'siltnk_merged', name: '筒仓/储罐 (Silo Tank)', color: '#A9A9A9' },
    // 非底图不显示水深点（但服务器上有 soundg 数据，如需要可启用）
    // { id: 'soundg_merged', name: '水深点 (Sounding)', color: '#4682B4' },
    { id: 'topmar_merged', name: '顶标 (Topmark)', color: '#FFD700' },
    { id: 'tunnel_merged', name: '隧道 (Tunnel)', color: '#708090' },
    { id: 'unsare_merged', name: '不安全区域 (Unsurveyed Area)', color: '#FF8C8C' },
    { id: 'uwtroc_merged', name: '水下岩石 (Underwater Rock)', color: '#8B4513' },
    { id: 'wattur_merged', name: '水流湍急区 (Water Turbulence)', color: '#4682B4' },
    { id: 'wedklp_merged', name: '海藻 (Weed/Kelp)', color: '#50C878' },
    { id: 'wrecks_merged', name: '沉船 (Wreck)', color: '#8B0000' },
    { id: 'ospare_merged', name: '海洋保护区 (Offshore Production Area)', color: '#FF69B4' },
    { id: 'prcare_merged', name: '戒备区 (Precautionary Area)', color: '#98899F' },
    { id: 'rctlpt_merged', name: '推荐航迹点 (Recommended Track Point)', color: '#32CD32' },
    { id: 'rdosta_merged', name: '无线电台 (Radio Station)', color: '#DA70D6' },
    { id: 'tselne_merged', name: '交通分隔线 (Traffic Separation Line)', color: '#FF4500' },
    { id: 'tsezne_merged', name: '交通分隔区 (Traffic Separation Zone)', color: '#FF6347' },
    { id: 'ts_feb_merged', name: '交通分隔边界 (Traffic Separation Boundary)', color: '#FF8C00' },
    { id: 'ts_pad_merged', name: '交通分隔方案填充区 (TSS Padding)', color: '#FFB733' },
    { id: 'tssbnd_merged', name: '交通分隔方案边界 (TSS Boundary)', color: '#FFA500' },
    { id: 'tsslpt_merged', name: '交通分隔方案线 (TSS Line)', color: '#8F8193' },
    { id: 'topmar_merged', name: '顶标', color: '#0c0b08ff' }
];

/**
 * 显示加载指示器
 */
function showLoadingIndicator() {
    const loadingIndicator = document.getElementById('loading-indicator');
    if (loadingIndicator) {
        loadingIndicator.style.display = 'block';
    }
}

/**
 * 隐藏加载指示器
 */
function hideLoadingIndicator() {
    const loadingIndicator = document.getElementById('loading-indicator');
    if (loadingIndicator) {
        loadingIndicator.style.display = 'none';
    }
}


/**
 * 格式化日期时间
 */
function formatDateTime(dateString) {
    if (!dateString) return '-';
    try {
        const date = new Date(dateString);
        return date.toLocaleString('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    } catch (error) {
        return dateString;
    }
}
/**
 * 从API获取船舶数据 - 与数据库vessels表结构完全匹配
 */
async function fetchVessels() {
    try {
        const response = await fetch(`${API_BASE_URL}/vessels`);
        if (!response.ok) {
            throw new Error(`HTTP错误! 状态码: ${response.status}`);
        }
        const data = await response.json();
        
        // 增强的数据格式兼容处理
        let vesselsData = [];
        
        // 兼容多种返回格式
        if (Array.isArray(data)) {
            vesselsData = data;
        } else if (data.vessels && Array.isArray(data.vessels)) {
            vesselsData = data.vessels;
        } else if (data.data && Array.isArray(data.data)) {
            vesselsData = data.data;
        }
        
        // 对船舶数据进行标准化处理，严格按照数据库表结构
        const normalizedVessels = vesselsData.map(vessel => {
            if (!vessel || typeof vessel !== 'object') {
                return null;
            }
            
            // 安全获取并转换数据类型，严格匹配数据库表结构
            return {
                mmsi: vessel.mmsi !== undefined ? parseInt(vessel.mmsi) : null, // 主键，必须为整数
                vessel_name: vessel.vessel_name || vessel.name || '未知船舶', // 船名
                ship_type: vessel.ship_type !== undefined ? parseInt(vessel.ship_type) : null, // 船舶类型
                length: vessel.length !== undefined ? parseInt(vessel.length) : null, // 船长(米)
                width: vessel.width !== undefined ? parseInt(vessel.width) : null, // 船宽(米)
                created_at: vessel.created_at || vessel.timestamp || new Date().toISOString() // 创建时间
            };
        }).filter(vessel => vessel !== null && vessel.mmsi !== null); // 过滤掉无效的船舶数据
        
        return normalizedVessels;
    } catch (error) {
        console.error('获取船舶数据异常:', error);
        showError(`获取船舶数据失败: ${error.message}`);
        // 返回空数组，不再使用演示/模拟数据
        return [];
    }
}
/**
 * 从API获取报警数据 - 与数据库alerts表结构完全匹配
 */
async function fetchAlerts(mmsi = null) {
    showLoadingIndicator();
    
    try {
        let url = `${API_BASE_URL}/alerts`;
        if (mmsi) {
            url = `${API_BASE_URL}/alerts?mmsi=${mmsi}`;
        }
        
        console.log(`发送请求到: ${url}`);
        const response = await fetch(url);
        
        if (!response.ok) {
            throw new Error(`获取报警数据失败，状态码: ${response.status}`);
        }
        
        const data = await response.json();
        
        let alertsData = [];
        if (Array.isArray(data)) {
            alertsData = data;
        } else if (data.alerts && Array.isArray(data.alerts)) {
            alertsData = data.alerts;
        } else if (data.data && Array.isArray(data.data)) {
            alertsData = data.data;
        }
        
        // 对数据进行标准化处理，确保所有必要字段都有值
        const normalizedAlerts = alertsData.map(alert => {
            if (!alert || typeof alert !== 'object') {
                return null;
            }
            
            return {
                id: alert.id !== undefined ? alert.id : null,
                mmsi: alert.mmsi !== undefined ? parseInt(alert.mmsi) : null,
                alert_type: alert.alert_type || '未知类型',
                title: alert.title || '未知标题',
                description: alert.description || '无描述',
                longitude: alert.longitude !== undefined ? parseFloat(alert.longitude) : null,
                latitude: alert.latitude !== undefined ? parseFloat(alert.latitude) : null,
                timestamp: alert.timestamp || alert.created_at || new Date().toISOString(),
                is_acknowledged: alert.is_acknowledged !== undefined ? alert.is_acknowledged : false
            };
        }).filter(alert => alert !== null && alert.mmsi !== null);
        
        console.log(`处理后得到 ${normalizedAlerts.length} 条报警数据`);
        return normalizedAlerts;
    } catch (error) {
        console.error('获取报警数据时发生错误:', error);
        alert(`获取报警数据失败: ${error.message}`);
        return [];
    } finally {
        hideLoadingIndicator();
    }
}

/**
 * 加载报警数据并更新表格和统计信息
 */
async function loadAlertsData() {
    showLoadingIndicator();
    
    try {
        const mmsi = document.getElementById('alert-vessel-select')?.value || null;
        const alerts = await fetchAlerts(mmsi);
        
        // 渲染报警数据表格
        renderAlertsTable(alerts);
        
        // 更新报警数据统计信息
        updateAlertStats(alerts);
    } finally {
        hideLoadingIndicator();
    }
}

/**
 * 清除所有报警数据
 */
function clearAlerts() {
    // 清除地图上的所有报警标记
    if (allLayers['alert_markers'] && allLayers['alert_markers'].getSource()) {
        allLayers['alert_markers'].getSource().clear();
        console.log('已清除地图上的所有报警标记');
    }
    
    // 清除表格中的报警数据
    const tableBody = document.querySelector('#alerts-table tbody');
    if (tableBody) {
        tableBody.innerHTML = '';
        const row = tableBody.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 10;
        cell.textContent = '暂无报警数据';
        cell.style.textAlign = 'center';
        cell.style.padding = '20px';
        console.log('已清除表格中的报警数据');
    }
    
    // 更新统计信息
    updateAlertStats([]);
    
    // 可选：如果需要重置下拉选择框
    const alertSelect = document.getElementById('alert-vessel-select');
    if (alertSelect) {
        alertSelect.value = '';
    }
    
    alert('已清除所有报警信息');
}

/**
 * 渲染报警数据表格
 */
function renderAlertsTable(alerts) {
    const tableBody = document.querySelector('#alerts-table tbody');
    if (!tableBody) return;
    
    // 添加调试日志，查看传入的数据结构
    
    tableBody.innerHTML = '';
    
    if (!alerts || alerts.length === 0) {
        const row = tableBody.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 10;
        cell.textContent = '暂无报警数据';
        cell.style.textAlign = 'center';
        cell.style.padding = '20px';
        return;
    }
    
    alerts.forEach(alert => {
        const row = tableBody.insertRow();
        
        // 确保所有字段都能正确显示
        row.insertCell().textContent = alert.id !== undefined ? alert.id : '-';
        row.insertCell().textContent = alert.mmsi !== undefined ? alert.mmsi : '-';
        
        // 添加船舶名称显示 - 参考位置数据实现方式
        const vesselInfo = currentVesselsData.find(v => v.mmsi === alert.mmsi);
        row.insertCell().textContent = vesselInfo ? vesselInfo.vessel_name : '-';
        
        row.insertCell().textContent = alert.alert_type || '-';
        row.insertCell().textContent = alert.title || '-';
        row.insertCell().textContent = alert.longitude !== undefined ? alert.longitude.toFixed(6) : '-';
        row.insertCell().textContent = alert.latitude !== undefined ? alert.latitude.toFixed(6) : '-';
        row.insertCell().textContent = alert.timestamp ? formatDateTime(alert.timestamp) : '-';
        row.insertCell().textContent = alert.is_acknowledged ? '已处理' : '未处理';
        
        const actionCell = row.insertCell();
        const mapBtn = document.createElement('button');
        mapBtn.className = 'action-btn';
        mapBtn.textContent = '定位到地图';
        mapBtn.addEventListener('click', async () => {
            if (alert.longitude && alert.latitude && map) {
                const view = map.getView();
                // 将经纬度坐标转换为地图投影坐标系
                const mapCoordinates = ol.proj.fromLonLat([alert.longitude, alert.latitude]);
                view.setCenter(mapCoordinates);
                view.setZoom(view.getMaxZoom());
                
                // 获取并显示该船舶的所有报警点
                try {
                    const allAlertsForVessel = await fetchAlerts(alert.mmsi);
                    if (allAlertsForVessel && allAlertsForVessel.length > 0) {
                        displayAllAlertsForVessel(allAlertsForVessel);
                    }
                } catch (error) {
                    console.error('获取船舶报警数据时发生错误:', error);
                }
                
                // 显示该船舶的轨迹（只显示当前船舶的轨迹）
                try {
                    // 确保船舶轨迹图层已在renderMap中创建
                    if (!allLayers['vessel_trajectory']) {
                        console.error('船舶轨迹图层未初始化');
                        return;
                    }
                    
                    // 确保船舶轨迹图层可见
                    allLayers['vessel_trajectory'].setVisible(true);
                    
                    // 清空图层中的所有要素，只显示当前船舶的轨迹
                    allLayers['vessel_trajectory'].getSource().clear();
                    
                    // 加载该船舶的位置数据
                    const vesselPositions = await loadVesselPositions(alert.mmsi);
                    
                    if (vesselPositions && vesselPositions.length > 0) {
                        // 将位置数据转换为OpenLayers要素
                        const features = positionsToFeatures(vesselPositions);
                        
                        // 添加要素到图层
                        allLayers['vessel_trajectory'].getSource().addFeatures(features);
                        
                        console.log(`已渲染船舶${alert.mmsi}的${features.length}个位置相关要素到地图`);
                    }
                } catch (error) {
                    console.error('加载船舶轨迹数据时发生错误:', error);
                }
            }
        });
        actionCell.appendChild(mapBtn);
    });
}

/**
 * 更新报警数据统计信息
 */
function updateAlertStats(alerts) {
    const totalAlertsEl = document.getElementById('total-alerts');
    const pendingAlertsEl = document.getElementById('pending-alerts');
    const lastAlertTimeEl = document.getElementById('last-alert-time');
    
    if (totalAlertsEl && pendingAlertsEl && lastAlertTimeEl) {
        // 计算总报警数
        totalAlertsEl.textContent = alerts.length;
        
        // 计算未处理的报警数
        const pendingAlerts = alerts.filter(alert => !alert.is_acknowledged).length;
        pendingAlertsEl.textContent = pendingAlerts;
        
        // 计算最后一次报警时间
        if (alerts.length > 0) {
            // 按时间戳排序，获取最新的报警
            const sortedAlerts = [...alerts].sort((a, b) => 
                new Date(b.timestamp) - new Date(a.timestamp)
            );
            lastAlertTimeEl.textContent = formatDateTime(sortedAlerts[0].timestamp);
        } else {
            lastAlertTimeEl.textContent = '--';
        }
    }
}

/**
 * 在地图上显示同一船舶的所有报警点
 */
function displayAllAlertsForVessel(alerts) {
    if (!map || !alerts || alerts.length === 0) {
        console.error('无效的地图或报警数据');
        return;
    }
    
    // 清除该船舶的所有旧报警点
    if (allLayers['alert_markers']) {
        const source = allLayers['alert_markers'].getSource();
        const mmsi = alerts[0].mmsi;
        const existingFeatures = source.getFeatures().filter(feature => 
            feature.get('mmsi') === mmsi
        );
        existingFeatures.forEach(feature => source.removeFeature(feature));
    }
    
    // 为每个报警点调用markAlertPointOnMap函数
    alerts.forEach(alert => {
        markAlertPointOnMap(alert);
    });
    
    // 如果有报警点，调整地图视野以显示所有报警点
    if (alerts.length > 1) {
        try {
            // 将经纬度转换为地图投影坐标后再计算范围
            const projPoints = alerts.map(alert => ol.proj.fromLonLat([alert.longitude, alert.latitude]));
            const extent = ol.extent.boundingExtent(projPoints);
            
            // 获取当前视图
            const view = map.getView();
            
            // 计算适合所有点的视野
            const fitOptions = {
                padding: [50, 50, 50, 50], // 为周围留出边距
                maxZoom: view.getMaxZoom() - 2 // 避免缩放到最大级别
            };
            
            // 调整视图以显示所有点
            view.fit(extent, fitOptions);
        } catch (error) {
            console.error('调整地图视野失败:', error);
        }
    }
}

/**
 * 在地图上标记报警点
 */
function markAlertPointOnMap(alert) {
    if (!map || !alert || !alert.longitude || !alert.latitude) {
        console.error('无效的地图或报警数据');
        return;
    }
    
    // 创建报警图层（如果不存在）
    if (!allLayers['alert_markers']) {
        const vectorSource = new ol.source.Vector({});
        const layer = new ol.layer.Vector({
            source: vectorSource,
            zIndex: 1002, // 确保在船舶和轨迹之上
            style: function(feature) {
                const properties = feature.getProperties();
                const alertType = properties.alert_type || 'default';
                
                // 根据报警类型设置不同的颜色
                let color = '#FF0000'; // 默认红色
                if (alertType.includes('碰撞')) {
                    color = '#FF0000'; // 碰撞报警 - 红色
                } else if (alertType.includes('偏离')) {
                    color = '#FFA500'; // 偏离航线 - 橙色
                } else if (alertType.includes('速度')) {
                    color = '#FFFF00'; // 速度异常 - 黄色
                }
                
                return new ol.style.Style({
                    // 创建一个圆形标记
                    image: new ol.style.Circle({
                        radius: 10,
                        fill: new ol.style.Fill({ color: color }),
                        stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                    }),
                    // 添加脉冲效果的外环
                    text: new ol.style.Text({
                        text: '', // 为空文本，但用于显示图标
                        font: '1px Arial',
                        fill: new ol.style.Fill({ color: 'transparent' }),
                        // 脉冲效果通过CSS在外部实现
                    })
                });
            }
        });
        
        allLayers['alert_markers'] = layer;
        map.addLayer(layer);
    }
    
    // 获取报警图层的数据源
    const source = allLayers['alert_markers'].getSource();
    
    // 清除之前的报警标记
    const existingAlerts = source.getFeatures().filter(feature => 
        feature.get('alert_id') === alert.id
    );
    existingAlerts.forEach(feature => source.removeFeature(feature));
    
    // 创建新的报警点Feature
    const alertFeature = new ol.Feature({
        geometry: new ol.geom.Point(ol.proj.fromLonLat([alert.longitude, alert.latitude])),
        alert_id: alert.id,
        mmsi: alert.mmsi,
        alert_type: alert.alert_type,
        title: alert.title,
        timestamp: alert.timestamp,
        is_acknowledged: alert.is_acknowledged
    });
    
    // 添加到图层
    source.addFeature(alertFeature);
    
    // 如果报警未处理，添加闪烁动画效果
    if (!alert.is_acknowledged) {
        // 使用OpenLayers的样式更新来实现闪烁效果
        let isVisible = true;
        const blinkInterval = setInterval(() => {
            isVisible = !isVisible;
            if (alertFeature) {
                alertFeature.changed(); // 触发样式重新计算
            } else {
                clearInterval(blinkInterval);
            }
        }, 500);
        
        // 5秒后停止闪烁
        setTimeout(() => {
            clearInterval(blinkInterval);
            if (alertFeature) {
                alertFeature.changed();
            }
        }, 5000);
    }
}

/**
 * 从API获取船舶位置数据 - 与数据库vessel_positions表结构完全匹配
 */
async function fetchVesselPositions(mmsi = null) {
    try {
        let url;
        if (mmsi) {
            // 如果指定了MMSI，使用vessel_positions端点
            url = `${API_BASE_URL}/vessel_positions?mmsi=${mmsi}`;
        } else {
            // 先尝试使用latest_positions端点获取所有船舶的最新位置
            url = `${API_BASE_URL}/latest_positions`;
        }
        console.log(`发送请求到: ${url}`);
        const response = await fetch(url);
        if (!response.ok) {
            // 如果latest_positions端点失败，且没有指定MMSI，使用后备方案
            if (!mmsi) {
                console.log('latest_positions端点失败，尝试使用后备方案：获取所有船舶的位置数据');
                // 获取所有船舶数据
                const vessels = await fetchVessels();
                if (vessels && vessels.length > 0) {
                    // 尝试获取所有船舶的位置数据
                    
                    // 创建一个数组来存储所有船舶的位置数据
                    const allPositions = [];
                    
                    // 依次获取每艘船舶的位置数据
                    for (const vessel of vessels) {
                        try {
                            const vesselUrl = `${API_BASE_URL}/vessel_positions?mmsi=${vessel.mmsi}`;
                            const vesselResponse = await fetch(vesselUrl);
                            if (vesselResponse.ok) {
                                const vesselData = await vesselResponse.json();
                                
                                // 处理数据格式兼容
                                let vesselPositionsData = [];
                                if (Array.isArray(vesselData)) {
                                    vesselPositionsData = vesselData;
                                } else if (vesselData.positions && Array.isArray(vesselData.positions)) {
                                    vesselPositionsData = vesselData.positions;
                                } else if (vesselData.data && Array.isArray(vesselData.data)) {
                                    vesselPositionsData = vesselData.data;
                                }
                                
                                // 标准化处理
                                const normalizedVesselPositions = vesselPositionsData.map(position => {
                                    if (!position || typeof position !== 'object') {
                                        return null;
                                    }
                                    
                                    return {
                                        id: position.id !== undefined ? position.id : null,
                                        mmsi: position.mmsi !== undefined ? parseInt(position.mmsi) : null,
                                        timestamp: position.timestamp || new Date().toISOString(),
                                        longitude: position.longitude !== undefined ? parseFloat(position.longitude) : null,
                                        latitude: position.latitude !== undefined ? parseFloat(position.latitude) : null,
                                        sog: position.sog !== undefined ? parseFloat(position.sog) : null,
                                        cog: position.cog !== undefined ? parseFloat(position.cog) : null,
                                        heading: position.heading !== undefined ? parseInt(position.heading) : null,
                                        created_at: position.created_at || position.timestamp || new Date().toISOString()
                                    };
                                }).filter(position => position !== null && position.mmsi !== null && position.longitude !== null && position.latitude !== null);
                                
                                // 将该船舶的位置数据添加到总数组中
                                allPositions.push(...normalizedVesselPositions);
                            }
                        } catch (error) {
                            console.error(`获取船舶(${vessel.mmsi})位置数据失败:`, error);
                            // 继续尝试获取其他船舶的数据
                            continue;
                        }
                    }
                    
                    // 如果成功获取到任何船舶的位置数据，返回所有数据
                    if (allPositions.length > 0) {
                        console.log(`使用后备方案获取到${allPositions.length}条位置数据`);
                        return allPositions;
                    }
                }
            }
            
            // 如果后备方案也失败或指定了MMSI，抛出原始错误
            throw new Error(`HTTP错误! 状态码: ${response.status}`);
        }
        
        // 原始API调用成功的情况
        const data = await response.json();
        console.log('获取到的位置数据:', data);
        
        // 增强的数据格式兼容处理
        let positionsData = [];
        
        // 兼容多种返回格式
        if (Array.isArray(data)) {
            positionsData = data;
        } else if (data.positions && Array.isArray(data.positions)) {
            positionsData = data.positions;
        } else if (data.data && Array.isArray(data.data)) {
            positionsData = data.data;
        }
        
        // 对位置数据进行标准化处理，严格按照数据库表结构
        const normalizedPositions = positionsData.map(position => {
            if (!position || typeof position !== 'object') {
                return null;
            }
            
            // 安全获取并转换数据类型，严格匹配数据库表结构
            return {
                id: position.id !== undefined ? position.id : null, // 主键
                mmsi: position.mmsi !== undefined ? parseInt(position.mmsi) : null, // 船舶MMSI
                timestamp: position.timestamp || new Date().toISOString(), // 时间戳
                longitude: position.longitude !== undefined ? parseFloat(position.longitude) : null, // 经度
                latitude: position.latitude !== undefined ? parseFloat(position.latitude) : null, // 纬度
                sog: position.sog !== undefined ? parseFloat(position.sog) : null, // 航速
                cog: position.cog !== undefined ? parseFloat(position.cog) : null, // 航向
                heading: position.heading !== undefined ? parseInt(position.heading) : null, // 船首向
                created_at: position.created_at || position.timestamp || new Date().toISOString() // 创建时间
            };
        }).filter(position => position !== null && position.mmsi !== null && position.longitude !== null && position.latitude !== null); // 过滤掉无效的位置数据
        
        return normalizedPositions;
    } catch (error) {
        showError(`获取船舶位置数据失败: ${error.message}`);
        // 返回空数组，不再使用演示/模拟数据
        return [];
    }
}



/**
 * 加载并显示船舶数据
 */
async function loadVesselsData() {
    showLoadingIndicator();
    
    try {
        const vessels = await fetchVessels();
        
        // 存储当前船舶数据，供位置数据渲染使用
        currentVesselsData = vessels;
        
        renderVesselsTable(vessels);
        updateVesselSelectOptions(vessels);
    } catch (error) {
    } finally {
        hideLoadingIndicator();
    }
}



/**
 * 初始化船舶轨迹图层样式
 * 注意：图层本身已在renderMap中创建
 */
function initializeVesselTrajectoryLayer() {
    if (!allLayers['vessel_trajectory']) {
        console.error('船舶轨迹图层未初始化');
        return;
    }
    
    // 设置船舶轨迹图层的样式
    allLayers['vessel_trajectory'].setStyle(function(feature) {
        const properties = feature.getProperties();
        const shipType = properties.ship_type || 'default';
        const isLatestPoint = properties.isLatestPoint || false;
        const trackType = properties.trackType || 'normal';
        const isAbnormal = trackType === 'abnormal';
        
        // 为了确保颜色不会显示为白色，添加额外的颜色映射检查
        let color = SHIP_TYPE_COLORS[shipType] || SHIP_TYPE_COLORS.default;
        // 检查颜色是否为白色或无效，如果是则使用默认紫色
        if (!color || color === '#FFFFFF' || color === 'white') {
            color = SHIP_TYPE_COLORS.default;
        }
        
        // 根据轨迹类型设置不同样式
        let lineDash = [5, 5]; // 默认虚线
        let lineWidth = 3;
        let zIndex = 400;
        
        if (isAbnormal) {
            // 异常轨迹段 - 使用点线样式，更粗的线条，更高的z-index
            lineDash = [2, 2];
            lineWidth = 4;
            zIndex = 450;
        }
        
        // 轨迹线样式 - 只保留线条样式，移除点和图标
        const lineStyle = new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: color,
                width: lineWidth,
                lineDash: lineDash
            }),
            zIndex: zIndex
        });
        
        // 仅返回线条样式，不显示任何点或图标
        return [lineStyle];
    });
}



/**
 * 将船舶位置数据转换为OpenLayers要素
 */
function positionsToFeatures(positions) {
    const features = [];
    const mmsiGroups = {};
    
    // 增加数据验证
    if (!positions || !Array.isArray(positions)) {
        console.error('无效的位置数据:', positions);
        return features;
    }
    
    // 按MMSI分组位置数据，增强兼容性处理
    positions.forEach(position => {
        // 确保位置数据有效并有必要的属性
        if (!position || typeof position !== 'object') {
            return;
        }
        
        // 安全获取MMSI，确保数据类型一致
        let mmsi = position.mmsi;
        if (mmsi === undefined || mmsi === null) {
            return;
        }
        
        // 确保MMSI是字符串格式用于统一比较
        mmsi = String(mmsi);
        
        // 安全获取经纬度
        const longitude = parseFloat(position.longitude);
        const latitude = parseFloat(position.latitude);
        
        // 验证经纬度是否有效
        if (isNaN(longitude) || isNaN(latitude)) {
            return;
        }
        
        if (!mmsiGroups[mmsi]) {
            mmsiGroups[mmsi] = [];
        }
        
        // 创建一个标准化的位置对象，确保所有需要的属性都存在
        const normalizedPosition = {
            mmsi: mmsi,
            longitude: longitude,
            latitude: latitude,
            timestamp: position.timestamp || new Date().toISOString(),
            sog: position.sog !== undefined ? parseFloat(position.sog) : 0,
            cog: position.cog !== undefined ? parseFloat(position.cog) : 0,
            heading: position.heading !== undefined ? parseFloat(position.heading) : 0,
            created_at: position.created_at || position.timestamp || new Date().toISOString()
        };
        
        mmsiGroups[mmsi].push(normalizedPosition);
    });
        
    // 对每个MMSI创建轨迹和点
    Object.keys(mmsiGroups).forEach(mmsi => {
        const mmsiPositions = mmsiGroups[mmsi];
        
        // 按时间排序
        mmsiPositions.sort((a, b) => {
            try {
                return new Date(a.timestamp) - new Date(b.timestamp);
            } catch (error) {
                return 0;
            }
        });
        
        // 查找对应的船舶信息，增强MMSI匹配的健壮性
        const vesselInfo = currentVesselsData.find(v => {
            if (!v || !v.mmsi) return false;
            return String(v.mmsi) === mmsi;
        }) || {};
        
        
        // 创建轨迹线，处理异常点
        const coordinates = [];
        const abnormalSegments = [];
        
        if (mmsiPositions.length > 0) {
            // 始终保留起始点
            coordinates.push([mmsiPositions[0].longitude, mmsiPositions[0].latitude]);
            
            // 检测并处理异常点
            for (let i = 1; i < mmsiPositions.length - 1; i++) {
                const prevPos = mmsiPositions[i - 1];
                const currPos = mmsiPositions[i];
                const nextPos = mmsiPositions[i + 1];
                
                // 计算距离判断是否为异常点
                const distPrev = calculateDistance(prevPos, currPos);
                const distNext = calculateDistance(currPos, nextPos);
                
                // 如果两个连续距离都超过阈值，视为异常点
                const threshold = 0.1; // 距离阈值，单位：度
                if (distPrev > threshold && distNext > threshold) {
                    // 记录异常段，起始点为上一个点，终点为下一个点
                    abnormalSegments.push({
                        start: [prevPos.longitude, prevPos.latitude],
                        end: [nextPos.longitude, nextPos.latitude],
                        abnormalPoint: [currPos.longitude, currPos.latitude]
                    });
                } else {
                    // 正常点，添加到主轨迹
                    coordinates.push([currPos.longitude, currPos.latitude]);
                }
            }
            
            // 始终保留终点
            if (mmsiPositions.length > 1) {
                coordinates.push([mmsiPositions[mmsiPositions.length - 1].longitude, mmsiPositions[mmsiPositions.length - 1].latitude]);
            }
            
            // 创建主轨迹线
            if (coordinates.length > 1) {
                const lineFeature = new ol.Feature({
                    geometry: new ol.geom.LineString(coordinates.map(([lon, lat]) => ol.proj.fromLonLat([lon, lat]))),
                    mmsi: mmsi,
                    ship_type: vesselInfo.ship_type,
                    vessel_name: vesselInfo.vessel_name || `船舶 ${mmsi}`,
                    trackType: 'normal'
                });
                features.push(lineFeature);
            }
            
            // 创建异常段连接线
            abnormalSegments.forEach(segment => {
                // 异常段使用和正常轨迹相同的样式，但标记为异常
                const abnormalFeature = new ol.Feature({
                    geometry: new ol.geom.LineString([
                        ol.proj.fromLonLat(segment.start),
                        ol.proj.fromLonLat(segment.end)
                    ]),
                    mmsi: mmsi,
                    ship_type: vesselInfo.ship_type,
                    vessel_name: vesselInfo.vessel_name || `船舶 ${mmsi}`,
                    trackType: 'abnormal',
                    abnormalPoint: segment.abnormalPoint
                });
                features.push(abnormalFeature);
            });
        }
        
        // 为每个位置创建点要素
        mmsiPositions.forEach((position, index) => {
            const isLatestPoint = index === mmsiPositions.length - 1;
            
            // 检查该点是否为异常点
            let isAbnormalPoint = false;
            if (index > 0 && index < mmsiPositions.length - 1) {
                const prevPos = mmsiPositions[index - 1];
                const currPos = mmsiPositions[index];
                const nextPos = mmsiPositions[index + 1];
                
                // 使用与异常检测相同的逻辑
                const distPrev = calculateDistance(prevPos, currPos);
                const distNext = calculateDistance(currPos, nextPos);
                const threshold = 0.1;
                if (distPrev > threshold && distNext > threshold) {
                    isAbnormalPoint = true;
                }
            }
            
            const pointFeature = new ol.Feature({
                geometry: new ol.geom.Point(ol.proj.fromLonLat([position.longitude, position.latitude])),
                mmsi: position.mmsi,
                timestamp: position.timestamp,
                sog: position.sog,
                cog: position.cog,
                ship_type: vesselInfo.ship_type,
                vessel_name: vesselInfo.vessel_name || `船舶 ${mmsi}`,
                isLatestPoint: isLatestPoint,
                isAbnormalPoint: isAbnormalPoint
            });
            features.push(pointFeature);
        });
    });
    
    return features;
}

/**
 * 更新船舶位置数据统计信息
 */
function updatePositionStats(positions) {
    // 获取统计信息元素
    const totalPositionsEl = document.getElementById('total-positions');
    const totalVesselsEl = document.getElementById('total-vessels');
    const lastUpdateTimeEl = document.getElementById('last-update-time');
    const mapTrackCountEl = document.getElementById('map-track-count');
    
    if (totalPositionsEl && totalVesselsEl && lastUpdateTimeEl && mapTrackCountEl) {
        // 更新总位置点数
        totalPositionsEl.textContent = positions.length;
        
        // 计算涉及的船舶数量
        const uniqueMmsis = [...new Set(positions.map(p => p.mmsi))];
        totalVesselsEl.textContent = uniqueMmsis.length;
        
        // 更新最新更新时间
        const now = new Date();
        lastUpdateTimeEl.textContent = formatDateTime(now);
        
        // 更新地图上显示的轨迹数
        if (allLayers['vessel_trajectory'] && allLayers['vessel_trajectory'].getSource()) {
            const features = allLayers['vessel_trajectory'].getSource().getFeatures();
            // 过滤出轨迹线要素
            const lineFeatures = features.filter(f => f.getGeometry() instanceof ol.geom.LineString);
            mapTrackCountEl.textContent = lineFeatures.length;
        }
    }
}

/**
 * 渲染船舶位置数据到地图
 */
function renderVesselPositionsOnMap(positions) {
    if (!map) {
        console.error('地图对象未初始化');
        return;
    }
    
    
    // 初始化船舶轨迹图层样式
    initializeVesselTrajectoryLayer();
    
    // 确保船舶轨迹图层可见
    allLayers['vessel_trajectory'].setVisible(true);
    
    // 清空图层中的所有要素
    allLayers['vessel_trajectory'].getSource().clear();
    
    // 将位置数据转换为OpenLayers要素
    const features = positionsToFeatures(positions);
    
    // 添加要素到图层
    allLayers['vessel_trajectory'].getSource().addFeatures(features);
    
    
    // 更新地图上显示的轨迹数
    updatePositionStats(positions);
}

/**
 * 加载并显示船舶位置数据
 */
async function loadPositionsData() {
    showLoadingIndicator();
    
    try {
        const mmsi = document.getElementById('position-vessel-select')?.value || null;
        const positions = await fetchVesselPositions(mmsi);
        renderPositionsTable(positions);
        
        // 渲染船舶位置数据到地图
        renderVesselPositionsOnMap(positions);
        
        // 更新船舶位置数据统计信息
        updatePositionStats(positions);
    } finally {
        hideLoadingIndicator();
    }
}





/**
 * 搜索船舶
 */
async function searchVessel() {
    const searchTerm = document.getElementById('vessel-search')?.value.trim().toLowerCase();
    if (!searchTerm) {
        loadVesselsData();
        return;
    }
    
    showLoadingIndicator();
    
    try {
        const vessels = await fetchVessels();
        const filteredVessels = vessels.filter(vessel => 
            vessel.mmsi.toString().includes(searchTerm) ||
            (vessel.vessel_name && vessel.vessel_name.toLowerCase().includes(searchTerm))
        );
        renderVesselsTable(filteredVessels);
    } finally {
        hideLoadingIndicator();
    }
}

/**
 * 渲染船舶表格
 */
function renderVesselsTable(vessels) {
    const tableBody = document.querySelector('#vessels-table tbody');
    if (!tableBody) return;
    
    tableBody.innerHTML = '';
    
    if (!vessels || vessels.length === 0) {
        const row = tableBody.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 7;
        cell.textContent = '暂无船舶数据';
        cell.style.textAlign = 'center';
        cell.style.padding = '20px';
        return;
    }
    
    vessels.forEach(vessel => {
        const row = tableBody.insertRow();
        
        row.insertCell().textContent = vessel.mmsi || '-';
        row.insertCell().textContent = vessel.vessel_name || '-';
        row.insertCell().textContent = vessel.ship_type || '-';
        row.insertCell().textContent = vessel.length || '-';
        row.insertCell().textContent = vessel.width || '-';
        row.insertCell().textContent = formatDateTime(vessel.created_at);
        
        const actionCell = row.insertCell();
        const viewBtn = document.createElement('button');
        viewBtn.className = 'action-btn';
        viewBtn.textContent = '查看详情';
        viewBtn.addEventListener('click', async () => {
            try {
                // 切换到位置数据标签页并筛选该船舶
                document.querySelector('.tab-btn[data-tab="positions"]').click();
                const positionSelect = document.getElementById('position-vessel-select');
                if (positionSelect) {
                    positionSelect.value = vessel.mmsi;
                    positionSelect.dispatchEvent(new Event('change'));
                }
                
                // 查找该船舶的最新位置数据进行地图定位
                const positions = await fetchVesselPositions(vessel.mmsi);
                if (positions && positions.length > 0 && map) {
                    // 获取最新的位置点
                    const latestPosition = positions.reduce((latest, current) => {
                        return new Date(current.timestamp) > new Date(latest.timestamp) ? current : latest;
                    });
                    
                    // 定位到该船舶的最新位置
                    const view = map.getView();
                    const mapCoordinates = ol.proj.fromLonLat([latestPosition.longitude, latestPosition.latitude]);
                    view.setCenter(mapCoordinates);
                    view.setZoom(Math.min(15, view.getMaxZoom()));
                    
                    // 确保船舶轨迹图层可见并正确初始化
                    if (allLayers['vessel_trajectory']) {
                        allLayers['vessel_trajectory'].setVisible(true);
                        // 渲染该船舶的轨迹到地图
                        renderVesselPositionsOnMap(positions);
                    }
                    
                    // 更新船舶详情显示
                    const featureDetails = document.getElementById('feature-details');
                    if (featureDetails) {
                        const clickInfo = document.getElementById('click-info');
                        const pixel = map.getPixelFromCoordinate(ol.proj.fromLonLat([latestPosition.longitude, latestPosition.latitude]));
                        
                        // 设置船舶详情内容
                        let infoContent = `
                            <div style="font-weight: bold; margin-bottom: 5px;">船舶详情</div>
                            <div>MMSI: ${vessel.mmsi}</div>
                            <div>船舶名称: ${vessel.vessel_name || '-'}</div>
                            <div>船舶类型: ${vessel.ship_type || '-'}</div>
                            <div>长度: ${vessel.length || '-'} 米</div>
                            <div>宽度: ${vessel.width || '-'} 米</div>
                            <div>最新位置时间: ${formatDateTime(latestPosition.timestamp)}</div>
                            <div>最新位置: ${latestPosition.latitude.toFixed(6)}, ${latestPosition.longitude.toFixed(6)}</div>
                            <div>航速: ${latestPosition.sog || '-'} 节</div>
                            <div>航向: ${latestPosition.cog || '-'} 度</div>
                        `;
                        
                        featureDetails.innerHTML = infoContent;
                        
                        // 设置点击信息面板位置并显示
                        clickInfo.style.left = (pixel[0] + 10) + 'px';
                        clickInfo.style.top = (pixel[1] - 10) + 'px';
                        clickInfo.style.display = 'block';
                    }
                } else {
                }
            } catch (error) {
            }
        });
        actionCell.appendChild(viewBtn);
    });
}

/**
 * 渲染船舶位置表格
 */
function renderPositionsTable(positions) {
    const tableBody = document.querySelector('#positions-table tbody');
    if (!tableBody) return;
    
    // 添加调试日志，查看传入的数据结构
    
    tableBody.innerHTML = '';
    
    if (!positions || positions.length === 0) {
        const row = tableBody.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 8;
        cell.textContent = '暂无位置数据';
        cell.style.textAlign = 'center';
        cell.style.padding = '20px';
        return;
    }
    
    positions.forEach(position => {
        const row = tableBody.insertRow();
        
        // 确保所有字段都能正确显示，增强数据处理逻辑
        row.insertCell().textContent = position.id !== undefined ? position.id : '-';
        row.insertCell().textContent = position.mmsi !== undefined ? position.mmsi : '-';
        row.insertCell().textContent = position.timestamp ? formatDateTime(position.timestamp) : '-';
        row.insertCell().textContent = position.longitude !== undefined ? position.longitude.toFixed(6) : '-';
        row.insertCell().textContent = position.latitude !== undefined ? position.latitude.toFixed(6) : '-';
        row.insertCell().textContent = position.sog !== undefined ? position.sog : '-';
        row.insertCell().textContent = position.cog !== undefined ? position.cog : '-';
        
        const actionCell = row.insertCell();
        const mapBtn = document.createElement('button');
        mapBtn.className = 'action-btn';
        mapBtn.textContent = '定位到地图';
        mapBtn.addEventListener('click', async () => {
            if (position.longitude && position.latitude && map) {
                    const view = map.getView();
                    // 将经纬度坐标转换为地图投影坐标系
                    const mapCoordinates = ol.proj.fromLonLat([position.longitude, position.latitude]);
                    view.setCenter(mapCoordinates);
                    view.setZoom(view.getMaxZoom());
                
                // 确保船舶轨迹图层可见并正确初始化
                if (allLayers['vessel_trajectory']) {
                    allLayers['vessel_trajectory'].setVisible(true);
                    initializeVesselTrajectoryLayer();
                }
                
                // 获取该船舶的所有位置数据并渲染轨迹
                if (position.mmsi) {
                    try {
                        const vesselPositions = await fetchVesselPositions(position.mmsi);
                        if (vesselPositions && vesselPositions.length > 0) {
                            renderVesselPositionsOnMap(vesselPositions);
                        }
                    } catch (error) {
                    }
                }
            }
        });
        actionCell.appendChild(mapBtn);
    });
}



/**
 * 更新船舶选择下拉框
 */
function updateVesselSelectOptions(vessels) {
    // 初始化位置数据下拉框
    const positionSelect = document.getElementById('position-vessel-select');
    if (positionSelect) {
        // 保存当前选中的值
        const currentValue = positionSelect.value;
        
        // 清空选项
        positionSelect.innerHTML = '<option value="">选择船舶</option>';
        
        // 添加选项
        vessels.forEach(vessel => {
            const option = document.createElement('option');
            option.value = vessel.mmsi;
            option.textContent = `${vessel.vessel_name || '未知船舶'} (${vessel.mmsi})`;
            positionSelect.appendChild(option);
        });
        
        // 恢复选中状态
        positionSelect.value = currentValue;
    }
    
    // 初始化报警信息下拉框
    const alertSelect = document.getElementById('alert-vessel-select');
    if (alertSelect) {
        // 保存当前选中的值
        const currentValue = alertSelect.value;
        
        // 清空选项
        alertSelect.innerHTML = '<option value="">全部船舶</option>';
        
        // 添加选项
        vessels.forEach(vessel => {
            const option = document.createElement('option');
            option.value = vessel.mmsi;
            option.textContent = `${vessel.vessel_name || '未知船舶'} (${vessel.mmsi})`;
            alertSelect.appendChild(option);
        });
        
        // 恢复选中状态
        alertSelect.value = currentValue;
    }
}

// 已移除演示/模拟船舶与位置数据函数，避免在无后端时注入伪数据

/**
 * 根据图层ID和配置创建样式函数
 */
/**
 * 计算两点之间的距离（使用简化的球面距离公式）
 */
function calculateDistance(pos1, pos2) {
    const R = 6371e3; // 地球半径（米）
    const lat1 = toRadians(pos1.latitude);
    const lat2 = toRadians(pos2.latitude);
    const lon1 = toRadians(pos1.longitude);
    const lon2 = toRadians(pos2.longitude);
    
    // 简化的距离计算（适合小距离，在地图上表现为度数差）
    // 对于本应用的目的，直接返回度数差已经足够用于异常点检测
    const dLat = Math.abs(lat2 - lat1);
    const dLon = Math.abs(lon2 - lon1);
    
    // 使用勾股定理计算两点之间的直线距离（以度为单位）
    return Math.sqrt(dLat * dLat + dLon * dLon);
}

/**
 * 将角度转换为弧度
 */
function toRadians(degrees) {
    return degrees * (Math.PI / 180);
}

// 全局开关：控制是否显示瓦片序号


// 全局瓦片序号缓存对象已删除，不再使用缓存
// let tileIdCache = {};
// let currentTileId = 1; // 初始序号
let map; // 声明全局map对象
let zoomSnapLock = false; // 缩放量化锁，避免递归触发
let lastSnappedZoomInt = null; // 上一次对齐后的整数缩放级别

// 点隐藏检查的缓存（避免重复检查）
let pointHidingCache = new Map(); // key: "featureId_scale_zoom", value: boolean
let lastCacheClearTime = Date.now();

 /**
 * 清空点隐藏缓存
 */
function clearPointHidingCache() {
    pointHidingCache.clear();
    lastCacheClearTime = Date.now();
    if (DEBUG_POINT_HIDING) {
        console.log('🔄 已清空点隐藏缓存');
    }
}

/**
 * 强制刷新所有点图层的渲染（带延迟重试机制）
 * 用于在面图层可见性变化后，重新计算点是否应该被隐藏
 * @param {number} retryCount - 重试次数（内部使用）
 */
function refreshAllPointLayers(retryCount = 0) {
    if (!ENABLE_POINT_HIDING_BY_POLYGON) return; // 如果功能未启用，不需要刷新
    
    // 清空缓存，强制重新检查
    clearPointHidingCache();
    
    // 点状图层列表（需要刷新的图层）
    const pointLayerTypes = [
        'lights_merged', 'bcncar_merged', 'bcnisd_merged', 'bcnlat_merged', 
        'bcnspp_merged', 'boyisd_merged', 'boylat_merged', 'boysaw_merged', 
        'boyspp_merged', 'forstc_merged', 'pilbop_merged', 'sistat_merged', 
        'litves_merged', 'topmar_merged', 'uwtroc_merged',  // 🔥 已删除 sistaw_merged
        'morfac_merged', 'rscsta_merged', 'rtpbcn_merged', 'rdosta_merged', 
        'achbrt_merged', 'lndmrk_merged', 'ofsplf_merged'
    ];
    
    // 遍历所有图层，找到点图层并强制刷新
    Object.keys(allLayers).forEach(layerKey => {
        // 检查是否是点图层（包含点图层类型名）
        const isPointLayer = pointLayerTypes.some(pointType => layerKey.includes(pointType));
        
        if (isPointLayer) {
            const layer = allLayers[layerKey];
            if (layer && layer.changed) {
                // 调用 changed() 方法触发图层重新渲染
                layer.changed();
                
                if (DEBUG_POINT_HIDING && Math.random() < 0.1) {
                    console.log(`🔄 刷新点图层: ${layerKey}`);
                }
            }
        }
    });
    
    // 重试机制：再等待一段时间后再刷新一次，确保瓦片已加载
    // 最多重试2次
    if (retryCount < 2) {
        const retryDelay = retryCount === 0 ? 500 : 1000; // 第一次500ms，第二次1000ms
        setTimeout(() => {
            clearPointHidingCache();
            refreshAllPointLayers(retryCount + 1);
        }, retryDelay);
    }
}

/**
 * 检查点是否在特定类型的面上（根据配置规则）
 * @param {ol.Feature} feature - 当前点要素
 * @param {string} layerId - 点图层ID（如 'lights_merged'）
 * @param {string} currentScale - 当前比例尺（如 '8000'）
 * @returns {boolean} - 如果应该隐藏返回true，否则返回false
 */
function shouldHidePointOnSpecificPolygon(feature, layerId, currentScale) {
    // 如果功能被禁用，直接返回false
    if (!ENABLE_POINT_HIDING_BY_POLYGON) return false;
    
    // 获取当前zoom用于缓存键
    const currentZoom = map && map.getView() ? Math.round(map.getView().getZoom()) : 11;
    
    // 生成缓存键
    const featureId = feature.getId() || feature.ol_uid || '';
    const cacheKey = `${featureId}_${layerId}_${currentScale}_${currentZoom}_specific`;
    
    // 检查缓存
    if (pointHidingCache.has(cacheKey)) {
        return pointHidingCache.get(cacheKey);
    }
    
    // 提取基础图层类型名（去掉比例尺后缀，如 'lights_merged_8000' -> 'lights_merged'）
    const baseLayerType = layerId.replace(/_\d+$/, '');
    
    // 检查是否有针对此点类型的隐藏规则
    const hideOnPolygons = POINT_HIDE_ON_POLYGON_RULES[baseLayerType];
    if (!hideOnPolygons || hideOnPolygons.length === 0) {
        pointHidingCache.set(cacheKey, false);
        return false; // 没有规则，不隐藏
    }
    
    // 获取点坐标
    const geometry = feature.getGeometry();
    if (!geometry) {
        pointHidingCache.set(cacheKey, false);
        return false;
    }
    
    let pointCoord;
    if (geometry.getType() === 'Point') {
        pointCoord = geometry.getCoordinates();
    } else if (geometry.getType() === 'MultiPoint') {
        const coords = geometry.getCoordinates();
        if (coords && coords.length > 0) {
            pointCoord = coords[0];
        }
    } else {
        return false;
    }
    
    if (!pointCoord) return false;
    
    // 比例尺优先级：优先检查同比例尺和更高精度的面
    const scalePriority = {
        '8000': 6,
        '12000': 5,
        '15000': 4,
        '22000': 3,
        '45000': 2,
        '1210011': 1
    };
    
    const currentPriority = scalePriority[currentScale] || 0;
    
    // 获取所有比例尺，按精度从高到低排序
    const allScales = Object.keys(scalePriority).sort((a, b) => scalePriority[b] - scalePriority[a]);
    
    // 遍历应该隐藏在其上的面类型
    for (const polygonType of hideOnPolygons) {
        // 遍历所有比例尺（优先检查高精度）
        for (const scale of allScales) {
            const scalePrio = scalePriority[scale];
            
            // 只检查同等或更高精度的比例尺
            if (scalePrio < currentPriority) continue;
            
            // 构建可能的图层ID
            const possibleLayerIds = [
                `${polygonType}_${scale}`,           // 如 lndare_merged_8000
                `${scale}_${polygonType}`            // 如 8000_lndare_merged
            ];
            
            for (const polygonLayerId of possibleLayerIds) {
                const polygonLayer = allLayers[polygonLayerId];
                if (!polygonLayer) continue;
                
                // 检查图层是否可见
                if (!polygonLayer.getVisible || !polygonLayer.getVisible()) continue;
                
                const source = polygonLayer.getSource();
                if (!source) continue;
                
                // 创建点周围的小范围extent
                const resolution = map && map.getView() ? map.getView().getResolution() : 50;
                const tolerance = resolution * 5; // 5像素容差
                const extent = [
                    pointCoord[0] - tolerance,
                    pointCoord[1] - tolerance,
                    pointCoord[0] + tolerance,
                    pointCoord[1] + tolerance
                ];
                
                try {
                    // 检查矢量瓦片图层
                    if (source.getFeaturesInExtent) {
                        const nearbyFeatures = source.getFeaturesInExtent(extent);
                        
                        if (nearbyFeatures && nearbyFeatures.length > 0) {
                            for (const nearbyFeature of nearbyFeatures) {
                                const nearbyGeom = nearbyFeature.getGeometry();
                                if (!nearbyGeom) continue;
                                
                                const geomType = nearbyGeom.getType();
                                if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
                                    if (nearbyGeom.intersectsCoordinate(pointCoord)) {
                                        if (DEBUG_POINT_HIDING) {
                                        }
                                        pointHidingCache.set(cacheKey, true);
                                        return true;
                                    }
                                }
                            }
                        }
                    }
                    
                    // 检查普通矢量图层
                    if (source.getFeaturesAtCoordinate) {
                        const featuresAtPoint = source.getFeaturesAtCoordinate(pointCoord);
                        
                        if (featuresAtPoint && featuresAtPoint.length > 0) {
                            for (const nearbyFeature of featuresAtPoint) {
                                const nearbyGeom = nearbyFeature.getGeometry();
                                if (!nearbyGeom) continue;
                                
                                const geomType = nearbyGeom.getType();
                                if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
                                    if (DEBUG_POINT_HIDING) {
                                        console.log(`🚫 隐藏点: ${baseLayerType}[${currentScale}] 在 ${polygonType}[${scale}] 面上（普通矢量）`);
                                    }
                                    pointHidingCache.set(cacheKey, true);
                                    return true;
                                }
                            }
                        }
                    }
                } catch (e) {
                    console.debug(`检查特殊规则覆盖时出错: ${e.message}`);
                }
            }
        }
    }
    
    pointHidingCache.set(cacheKey, false);
    return false; // 没有被规则中的面覆盖
}

/**
 * 检查点要素位置是否被更高精度比例尺的面要素覆盖
 * @param {ol.Feature} feature - 当前点要素
 * @param {string} currentScale - 当前比例尺（如 '8000'）
 * @param {number} currentZoom - 当前缩放级别
 * @returns {boolean} - 如果应该隐藏返回true，否则返回false
 */
function shouldHidePointUnderHigherScalePolygon(feature, currentScale, currentZoom) {
    // 如果功能被禁用，直接返回false（不隐藏）
    if (!ENABLE_POINT_HIDING_BY_POLYGON) return false;
    
    // 获取点坐标（先获取，用于预计算缓存查询）
    const geometry = feature.getGeometry();
    if (!geometry) return false;
    
    let pointCoord;
    if (geometry.getType() === 'Point') {
        pointCoord = geometry.getCoordinates();
    } else if (geometry.getType() === 'MultiPoint') {
        const coords = geometry.getCoordinates();
        if (coords && coords.length > 0) {
            pointCoord = coords[0];
        }
    } else {
        return false; // 不是点
    }
    
    if (!pointCoord) return false;
    
    // 🚀 优先检查预计算缓存（最快，页面加载时已计算好）
    const precomputeKey = `${pointCoord[0].toFixed(2)}_${pointCoord[1].toFixed(2)}_${currentScale}_${currentZoom}`;
    if (precomputedHigherScaleCoverageCache.has(precomputeKey)) {
        return precomputedHigherScaleCoverageCache.get(precomputeKey);
    }
    
    // 生成运行时缓存键
    const featureId = feature.getId() || feature.ol_uid || '';
    const cacheKey = `${featureId}_${currentScale}_${currentZoom}_higher`;
    
    // 检查运行时缓存
    if (pointHidingCache.has(cacheKey)) {
        return pointHidingCache.get(cacheKey);
    }
    
    // 比例尺优先级映射（数值越大精度越高）
    const scalePriority = {
        '8000': 6,
        '12000': 5,
        '15000': 4,
        '22000': 3,
        '45000': 2,
        '1210011': 1
    };
    
    const currentPriority = scalePriority[currentScale];
    if (!currentPriority) return false;
    
    // 获取所有比例尺，按精度从高到低排序
    const allScales = Object.keys(scalePriority).sort((a, b) => scalePriority[b] - scalePriority[a]);
    
    // 遍历所有更高精度的比例尺
    for (const higherScale of allScales) {
        const higherPriority = scalePriority[higherScale];
        
        // 只检查比当前比例尺精度更高的
        if (higherPriority <= currentPriority) continue;
        
        // 检查该比例尺在当前zoom是否可见
        const scaleZoomRanges = {
            '1210011': { min: 0, max: 14 },
            '45000': { min: 10, max: 14 },
            '22000': { min: 11, max: 14 },
            '15000': { min: 11, max: 14 },
            '12000': { min: 11, max: 14 },
            '8000': { min: 11, max: 14 }
        };
        
        const range = scaleZoomRanges[higherScale];
        if (!range || currentZoom < range.min || currentZoom > range.max) continue;
        
        // 遍历该比例尺的所有图层，寻找可见的面图层
        const higherScaleLayerKeys = Object.keys(allLayers).filter(key => 
            key.includes(`_${higherScale}`) || key.startsWith(`${higherScale}_`)
        );
        
        for (const layerKey of higherScaleLayerKeys) {
            const layer = allLayers[layerKey];
            if (!layer) continue;
            
            // 检查图层是否可见
            if (!layer.getVisible || !layer.getVisible()) continue;
            
            const source = layer.getSource();
            if (!source) continue;
            
            // 创建点周围的小范围extent（容差约10像素）
            const resolution = map && map.getView() ? map.getView().getResolution() : 50;
            const tolerance = resolution * 10;
            const extent = [
                pointCoord[0] - tolerance,
                pointCoord[1] - tolerance,
                pointCoord[0] + tolerance,
                pointCoord[1] + tolerance
            ];
            
            try {
                // 对于矢量瓦片图层
                if (source.getFeaturesInExtent) {
                    const nearbyFeatures = source.getFeaturesInExtent(extent);
                    
                    if (nearbyFeatures && nearbyFeatures.length > 0) {
                        // 检查这些要素中是否有多边形
                        for (const nearbyFeature of nearbyFeatures) {
                            const nearbyGeom = nearbyFeature.getGeometry();
                            if (!nearbyGeom) continue;
                            
                            const geomType = nearbyGeom.getType();
                            
                            // 只关心多边形和多多边形
                            if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
                                // 检查点是否在多边形内或非常接近
                                if (nearbyGeom.intersectsCoordinate(pointCoord)) {
                                    // 找到了更高精度的面覆盖此点，隐藏当前点
                                    if (DEBUG_POINT_HIDING) {
                                    }
                                    pointHidingCache.set(cacheKey, true);
                                    return true;
                                }
                            }
                        }
                    }
                }
                
                // 对于普通矢量图层
                if (source.getFeaturesAtCoordinate) {
                    const featuresAtPoint = source.getFeaturesAtCoordinate(pointCoord);
                    
                    if (featuresAtPoint && featuresAtPoint.length > 0) {
                        for (const nearbyFeature of featuresAtPoint) {
                            const nearbyGeom = nearbyFeature.getGeometry();
                            if (!nearbyGeom) continue;
                            
                            const geomType = nearbyGeom.getType();
                            if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
                                if (DEBUG_POINT_HIDING) {
                                }
                                pointHidingCache.set(cacheKey, true);
                                return true;
                            }
                        }
                    }
                }
            } catch (e) {
                // 忽略错误（瓦片可能还未加载）
                console.debug(`检查覆盖时出错: ${e.message}`);
            }
        }
    }
    
    pointHidingCache.set(cacheKey, false);
    return false; // 没有被更高精度的面覆盖
}

// 🚀 预计算缓存：存储低精度点是否被高精度面覆盖
// key: "x_y_scale_zoom" -> boolean
const precomputedHigherScaleCoverageCache = new Map();
let isPrecomputing = false;

/**
 * 🚀 预计算函数：批量检查低精度点是否被高精度面覆盖
 * 按精度从低到高处理：45000 → 22000 → 15000 → 12000
 * 渐进式处理，不阻塞UI
 */
async function precomputePointCoverageByHigherScales() {
    if (isPrecomputing) {
        return;
    }
    
    if (!map || !allLayers) {
        return;
    }
    
    isPrecomputing = true;
    const startTime = Date.now();
    
    // 按精度从低到高处理（优先处理需要判断最多的）
    const scalesInOrder = ['45000', '22000', '15000', '12000'];
    
    // 点状图层类型（需要进行覆盖判断的）
    const pointLayerTypes = [
        'lights_merged', 'bcncar_merged', 'boycar_merged', 'bcnisd_merged',
        'bcnlat_merged', 'bcnspp_merged', 'boyisd_merged', 'boylat_merged',
        'boysaw_merged', 'boyspp_merged', 'litves_merged', 'topmar_merged'
    ];
    
    let totalProcessed = 0;
    let totalHidden = 0;
    
    for (const scale of scalesInOrder) {
        
        for (const layerType of pointLayerTypes) {
            const layerKey = `${scale}_${layerType}`;
            const layer = allLayers[layerKey];
            
            if (!layer) continue;
            
            const source = layer.getSource();
            if (!source || !source.getFeaturesInExtent) continue;
            
            // 获取当前视图范围（扩大一些以包含更多要素）
            const view = map.getView();
            const extent = view.calculateExtent(map.getSize());
            const expandedExtent = [
                extent[0] - (extent[2] - extent[0]) * 0.5,
                extent[1] - (extent[3] - extent[1]) * 0.5,
                extent[2] + (extent[2] - extent[0]) * 0.5,
                extent[3] + (extent[3] - extent[1]) * 0.5
            ];
            
            try {
                const features = source.getFeaturesInExtent(expandedExtent);
                
                for (let i = 0; i < features.length; i++) {
                    const feature = features[i];
                    const geometry = feature.getGeometry();
                    if (!geometry) continue;
                    
                    const geomType = geometry.getType();
                    if (geomType !== 'Point' && geomType !== 'MultiPoint') continue;
                    
                    let pointCoord;
                    if (geomType === 'Point') {
                        pointCoord = geometry.getCoordinates();
                    } else {
                        const coords = geometry.getCoordinates();
                        if (coords && coords.length > 0) {
                            pointCoord = coords[0];
                        }
                    }
                    
                    if (!pointCoord) continue;
                    
                    // 对每个可能的zoom级别预计算
                    const zoomRanges = { '45000': [10, 10], '22000': [11, 14], '15000': [11, 14], '12000': [11, 14] };
                    const [minZoom, maxZoom] = zoomRanges[scale] || [10, 14];
                    
                    for (let zoom = minZoom; zoom <= maxZoom; zoom++) {
                        const cacheKey = `${pointCoord[0].toFixed(2)}_${pointCoord[1].toFixed(2)}_${scale}_${zoom}`;
                        
                        // 如果已经计算过，跳过
                        if (precomputedHigherScaleCoverageCache.has(cacheKey)) continue;
                        
                        // 使用现有的判断逻辑
                        const isHidden = checkIfHiddenByHigherScalePolygon(pointCoord, scale, zoom);
                        precomputedHigherScaleCoverageCache.set(cacheKey, isHidden);
                        
                        totalProcessed++;
                        if (isHidden) totalHidden++;
                    }
                    
                    // 每处理100个点，让出控制权给浏览器
                    if (i % 100 === 0) {
                        await new Promise(resolve => setTimeout(resolve, 0));
                    }
                }
            } catch (e) {
                console.warn(`⚠️ 处理 ${layerKey} 时出错:`, e.message);
            }
        }
    }
    
    const elapsed = Date.now() - startTime;
    isPrecomputing = false;
}

/**
 * 辅助函数：检查点是否被高精度面覆盖（用于预计算）
 */
function checkIfHiddenByHigherScalePolygon(pointCoord, currentScale, currentZoom) {
    const scalePriority = {
        '1210011': 1,
        '45000': 2,
        '22000': 3,
        '15000': 4,
        '12000': 5,
        '8000': 6
    };
    
    const currentPriority = scalePriority[currentScale] || 0;
    const allScales = Object.keys(scalePriority).sort((a, b) => scalePriority[b] - scalePriority[a]);
    
    for (const higherScale of allScales) {
        const higherPriority = scalePriority[higherScale];
        if (higherPriority <= currentPriority) continue;
        
        // 检查该比例尺在当前zoom是否可见
        const scaleZoomRanges = {
            '1210011': { min: 0, max: 14 },
            '45000': { min: 10, max: 14 },
            '22000': { min: 11, max: 14 },
            '15000': { min: 11, max: 14 },
            '12000': { min: 11, max: 14 },
            '8000': { min: 11, max: 14 }
        };
        
        const range = scaleZoomRanges[higherScale];
        if (!range || currentZoom < range.min || currentZoom > range.max) continue;
        
        const higherScaleLayerKeys = Object.keys(allLayers).filter(key => 
            key.includes(`_${higherScale}`) || key.startsWith(`${higherScale}_`)
        );
        
        for (const layerKey of higherScaleLayerKeys) {
            const layer = allLayers[layerKey];
            if (!layer || !layer.getVisible || !layer.getVisible()) continue;
            
            const source = layer.getSource();
            if (!source) continue;
            
            const resolution = map && map.getView() ? map.getView().getResolution() : 50;
            const tolerance = resolution * 10;
            const extent = [
                pointCoord[0] - tolerance,
                pointCoord[1] - tolerance,
                pointCoord[0] + tolerance,
                pointCoord[1] + tolerance
            ];
            
            try {
                if (source.getFeaturesInExtent) {
                    const nearbyFeatures = source.getFeaturesInExtent(extent);
                    if (nearbyFeatures && nearbyFeatures.length > 0) {
                        for (const nearbyFeature of nearbyFeatures) {
                            const nearbyGeom = nearbyFeature.getGeometry();
                            if (!nearbyGeom) continue;
                            
                            const geomType = nearbyGeom.getType();
                            if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
                                if (nearbyGeom.intersectsCoordinate(pointCoord)) {
                                    return true; // 被覆盖
                                }
                            }
                        }
                    }
                }
            } catch (e) {
                // 忽略错误
            }
        }
    }
    
    return false;
}

// 全局图标与图片缓存（用于灯标合成）
const lightIconCache = new Map(); // cacheKey -> ol.style.Icon（按分辨率缩放）
const lightComposedCache = new Map(); // comboKey (body|flare|top) -> dataURL
const lightImageCache = new Map(); // filename -> Promise<HTMLImageElement>

// 清除灯标缓存的辅助函数（用于更新样式后刷新）
window.clearLightCache = function() {
    lightIconCache.clear();
    lightComposedCache.clear();
    if (map && map.render) {
        // 强制刷新所有灯标图层
        map.getLayers().forEach(layer => {
            const layerId = layer.get('id');
            if (layerId && layerId.includes('lights_merged')) {
                const source = layer.getSource();
                if (source && source.changed) {
                    source.changed();
                }
            }
        });
        map.render();
    }
};

// 加载图片（带缓存，避免重复请求）；加载失败返回null而不是抛错
// 返回格式：{ img: HTMLImageElement, canExport: boolean }
function loadLightImage(filename) {
    if (!filename) return Promise.resolve(null);
    if (lightImageCache.has(filename)) {
        return lightImageCache.get(filename);
    }
    const p = new Promise((resolve) => {
        const fullPath = `legend_out/lights/${filename}`;
        
        // 🔥 策略改变：直接不使用 crossOrigin，因为图片在同一域下
        // 如果真的遇到CORS问题，后面再处理
        const img = new Image();
        
        img.onload = () => {
            resolve(img);
        };
        
        img.onerror = () => {
            resolve(null);
        };
        img.src = fullPath;
    });
    lightImageCache.set(filename, p);
    return p;
}

/**
 * 创建灯标图标（多图层样式叠加：光芒+灯体+顶标）
 * 返回样式数组，OpenLayers会按顺序绘制
 * @param {Object} properties - 要素属性
 * @param {number} resolution - 当前分辨率
 * @param {ol.Feature} feature - 完整的要素对象（用于获取坐标）
 * @returns {Array<ol.style.Style>} - 样式数组
 */
function createLightIcon(properties, resolution, feature) {
    // 根据分辨率调整图标大小
    const baseScale = resolution < 50 ? 1.0 : resolution < 200 ? 0.8 : 0.6;
    
    // 尝试从属性中获取灯标信息（支持大小写和空值）
    let colour = properties.COLOUR || properties.colour || properties.Colour;
    let litchr = properties.LITCHR || properties.litchr || properties.Litchr;
    let topshp = properties.TOPSHP || properties.topshp || properties.Topshp;
    
    // 处理空字符串为 null
    if (colour === '' || colour === '""') colour = null;
    if (litchr === '' || litchr === '""') litchr = null;
    if (topshp === '' || topshp === '""') topshp = null;
    
    // 处理 COLOUR：可能是数组、字符串数组（例如 '["3"]'）、或其他杂格式
    if (colour !== undefined && colour !== null) {
        // 统一转字符串并裁剪空白
        let colourStr = String(colour).trim();
        // 情况1：字符串形式的数组
        if (colourStr.startsWith('[') && colourStr.endsWith(']')) {
            try {
                const parsed = JSON.parse(colourStr);
                if (Array.isArray(parsed)) {
                    colour = parsed.length === 1 ? String(parsed[0]) : parsed.join(',');
                } else {
                    colour = colourStr;
                }
            } catch (e) {
                // 无法JSON解析，退化为正则提取纯数字
                const m = colourStr.match(/\d+/g);
                colour = m ? (m.length === 1 ? m[0] : m.join(',')) : colourStr;
            }
        } else if (Array.isArray(colour)) {
            // 情况2：真实数组
            colour = colour.length === 1 ? String(colour[0]) : colour.join(',');
        } else {
            // 情况3：普通字符串，尝试提取数字序列
            const m = colourStr.match(/^\d+(?:,\d+)*$/) ? null : colourStr.match(/\d+/g);
            colour = m ? (m.length === 1 ? m[0] : m.join(',')) : colourStr;
        }
    }
    
    // 处理 LITCHR：可能是数字，需要映射为字母代码
    // S-57 标准 LITCHR 数值映射：
    // 1=white(W), 2=red(R), 3=green(G), 4=blue(Bu), 6=yellow(Y), 7=violet(V), 11=amber(Am), 25=orange(Or)
    if (litchr !== undefined && litchr !== null) {
        const litchrNum = Number(litchr);
        if (!isNaN(litchrNum)) {
            const litchrMap = {
                1: 'W',   // white
                2: 'R',   // red
                3: 'G',   // green
                4: 'Bu',  // blue
                6: 'Y',   // yellow
                7: 'V',   // violet - 用红色光芒替代
                11: 'Am', // amber
                25: 'Or'  // orange - 用黄色光芒替代
            };
            litchr = litchrMap[litchrNum] || null; // 未知值设为null，不显示光芒
        } else {
            litchr = String(litchr);
        }
    }
    
    // 处理 TOPSHP 为字符串，同时过滤 "undefined" 字符串
    if (topshp !== undefined && topshp !== null) {
        topshp = String(topshp);
        // 如果是字符串 "undefined"，设为 null
        if (topshp === 'undefined') topshp = null;
    }
    // 灯标配置映射
    const lightsConfig = {
        bodyColors: {
            '1': 'body_white.png',      // 白色
            '3': 'body_red.png',        // 红色
            '4': 'body_green.png',      // 绿色
            '5': 'body_blue.png',       // 🔵 蓝色（新增）
            '6': 'body_yellow.png',     // 黄色
            '7': 'body_grey.png',       // 🩶 灰色（新增）
            '11': 'body_black.png',     // 黑色
            '12': 'body_orange.png',    // 🟠 橙色（新增）
            // 组合颜色
            '3,4,3': 'body_red-green-red.png',
            '3,1': 'body_red-white.png',
            '3,1,3,1': 'body_red-white-red-white.png',
            '4,1,4': 'body_green-white-green.png',
            '11,6,11': 'body_black-yellow-black.png'
        },
        flareColors: {
            'R': 'flare_red.png',
            'G': 'flare_green.png',
            'Y': 'flare_yellow.png',
            'W': 'flare_yellow.png',  // 白色光芒用黄色替代（文件不存在）
            'Am': 'flare_yellow.png', // 琥珀色光芒用黄色替代（文件不存在）
            'V': 'flare_red.png',     // 紫色光芒用红色替代
            'Or': 'flare_yellow.png', // 橙色光芒用黄色替代
            'Bu': 'flare_green.png'   // 蓝色光芒用绿色替代
        },
        topmarkShapes: {
            '5': 'topmark_triangle.png',
            '6': 'topmark_triangle-down.png',
            '7': 'topmark_diamond.png',
            '8': 'topmark_cross.png',
            '10': 'topmark_cone.png',
            '11': 'topmark_cylinder.png',
            '12': 'topmark_sphere.png',
            '13': 'topmark_double-cone.png',
            '14': 'topmark_cone-up-cone-down.png',
            '18': 'topmark_double-sphere.png'
        }
    };
    
    // 选择文件（尽最大可能匹配）
    let bodyFile = null;
    let flareFile = null;
    let topmarkFile = null;

    // 灯体：严格匹配失败时，尝试去除空格再匹配
    if (colour) {
        const key = String(colour).trim();
        if (lightsConfig.bodyColors[key]) bodyFile = lightsConfig.bodyColors[key];
        else if (lightsConfig.bodyColors[key.replace(/\s+/g, '')]) bodyFile = lightsConfig.bodyColors[key.replace(/\s+/g, '')];
    }
    // 兜底：完全没有匹配时用黄体（白色、灰色、橙色已添加，不再替换）
    if (!bodyFile) bodyFile = 'body_yellow.png';

    // 🔍 智能光芒颜色：优先级 1.litves灯船 → 2.灯体颜色 → 3.LITCHR
    // 默认先使用灯体颜色
    let flareColor = null;
    
    // 优先级1：检查是否有灯船数据
    if (map && allLayers && feature) {
        const geometry = feature.getGeometry ? feature.getGeometry() : null;
        if (geometry && geometry.getCoordinates) {
            const pointCoord = geometry.getType() === 'Point' ? 
                geometry.getCoordinates() : 
                (geometry.getType() === 'MultiPoint' ? geometry.getCoordinates()[0] : null);
            
            if (pointCoord) {
                // 遍历所有比例尺的 litves_merged 图层
                const litvesLayerKeys = Object.keys(allLayers).filter(key => key.includes('litves_merged'));
                
                for (const layerKey of litvesLayerKeys) {
                    const litvesLayer = allLayers[layerKey];
                    if (!litvesLayer || !litvesLayer.getVisible || !litvesLayer.getVisible()) continue;
                    
                    const source = litvesLayer.getSource();
                    if (!source || !source.getFeaturesAtCoordinate) continue;
                    
                    try {
                        const litvesFeatures = source.getFeaturesAtCoordinate(pointCoord);
                        if (litvesFeatures && litvesFeatures.length > 0) {
                            // 精确匹配坐标：只有当灯船和灯标坐标完全一致时才使用
                            let matchedFeature = null;
                            const tolerance = 0.00001; // 设置很小的容差值（约1米）
                            
                            for (const litvesFeature of litvesFeatures) {
                                const litvesGeom = litvesFeature.getGeometry();
                                if (litvesGeom && litvesGeom.getCoordinates) {
                                    const litvesCoord = litvesGeom.getType() === 'Point' ? 
                                        litvesGeom.getCoordinates() : 
                                        (litvesGeom.getType() === 'MultiPoint' ? litvesGeom.getCoordinates()[0] : null);
                                    
                                    if (litvesCoord && 
                                        Math.abs(litvesCoord[0] - pointCoord[0]) < tolerance &&
                                        Math.abs(litvesCoord[1] - pointCoord[1]) < tolerance) {
                                        matchedFeature = litvesFeature;
                                        break;
                                    }
                                }
                            }
                            
                            if (!matchedFeature) {
                                continue; // 坐标不匹配，跳过这个图层
                            }
                            
                            // 找到灯船数据，提取 COLOUR
                            const litvesProp = matchedFeature.getProperties();
                            let litvesColour = litvesProp.COLOUR || litvesProp.colour || litvesProp.Colour;
                            
                            if (litvesColour) {
                                // 处理 COLOUR 格式（可能是数组字符串 '["3"]'）
                                let colourStr = String(litvesColour).trim();
                                if (colourStr.startsWith('[') && colourStr.endsWith(']')) {
                                    try {
                                        const parsed = JSON.parse(colourStr);
                                        if (Array.isArray(parsed) && parsed.length > 0) {
                                            colourStr = String(parsed[0]);
                                        }
                                    } catch (e) {
                                        const m = colourStr.match(/\d+/);
                                        if (m) colourStr = m[0];
                                    }
                                }
                                
                                // 将 litves 的 COLOUR 映射为光芒颜色
                                const litvesColorMap = {
                                    '1': 'W',   // 白色
                                    '3': 'R',   // 红色
                                    '4': 'G',   // 绿色
                                    '5': 'G',   // 🔵 蓝色 → 绿色光芒
                                    '6': 'Y',   // 黄色
                                    '7': 'W',   // 🩶 灰色 → 白色光芒
                                    '11': 'Am', // 琥珀色
                                    '12': 'Y'   // 🟠 橙色 → 黄色光芒
                                };
                                flareColor = litvesColorMap[colourStr] || null;
                                if (flareColor) {
                                    break; // 找到第一个就退出
                                }
                            }
                        }
                    } catch (e) {
                        // 忽略错误
                    }
                }
            }
        }
    }
    
    // 优先级2：如果没有灯船数据，默认使用灯体颜色作为光芒颜色
    // 🔥 修复：即使 colour 为 null，也要设置默认光芒（黄色）
    if (!flareColor) {
        if (colour) {
            const colourKey = String(colour).trim();
            const bodyToFlareMap = {
                '1': 'W',   // 白色灯体 → 白色光芒
                '3': 'R',   // 红色灯体 → 红色光芒
                '4': 'G',   // 绿色灯体 → 绿色光芒
                '5': 'G',   // 🔵 蓝色灯体 → 绿色光芒（蓝色光芒用绿色替代）
                '6': 'Y',   // 黄色灯体 → 黄色光芒
                '7': 'W',   // 🩶 灰色灯体 → 白色光芒
                '11': 'Am', // 黑色灯体 → 琥珀色光芒
                '12': 'Y'   // 🟠 橙色灯体 → 黄色光芒（橙色光芒用黄色替代）
            };
            flareColor = bodyToFlareMap[colourKey] || 'Y'; // 默认黄色
        } else {
            // 如果 colour 为 null（灯体已兜底为黄色），光芒也默认为黄色
            flareColor = 'Y';
        }
    }
    
    // 优先级3（可选）：如果前两者都没有，才考虑使用 LITCHR
    // 注释掉这段代码，完全忽略 LITCHR，只用 litves 和灯体颜色
    // if (!flareColor && litchr) {
    //     flareColor = litchr;
    //     console.log(`💡 [优先级3] 使用LITCHR: ${litchr}`);
    // }
    
    // 光芒：根据最终确定的颜色选择文件
    if (flareColor) {
        const key = String(flareColor).trim();
        if (lightsConfig.flareColors[key]) flareFile = lightsConfig.flareColors[key];
    }

    // 顶标：先尝试从属性获取，如果没有则根据灯体颜色推断默认顶标
    if (topshp) {
        const key = String(topshp).trim();
        if (lightsConfig.topmarkShapes[key]) topmarkFile = lightsConfig.topmarkShapes[key];
    }
    
    // 🎯 智能默认顶标：如果没有明确的顶标信息，根据实际显示的灯体颜色推断
    // 🔥 修复：即使 colour 为 null，也要根据 bodyFile 推断默认顶标
    if (!topmarkFile) {
        let actualColour = null;
        
        if (colour) {
            const colourKey = String(colour).trim();
            actualColour = colourKey;
        } else if (bodyFile === 'body_yellow.png') {
            // 如果 colour 为 null 但灯体是黄色，按黄色处理
            actualColour = '6';
        }
        
        // 根据实际灯体颜色选择默认顶标
        if (actualColour) {
            if (actualColour === '1') {
                // 白色灯体 -> 球形（Sphere）
                topmarkFile = 'topmark_sphere.png';
            } else if (actualColour === '3' || actualColour.includes('3')) {
                // 红色或包含红色 -> 四边形（菱形）
                topmarkFile = 'topmark_diamond.png';
            } else if (actualColour === '4' || actualColour.includes('4')) {
                // 绿色或包含绿色 -> 单个正三角
                topmarkFile = 'topmark_triangle.png';
            } else if (actualColour === '5') {
                // 🔵 蓝色灯体 -> 双锥形（Double Cone）
                topmarkFile = 'topmark_double-cone.png';
            } else if (actualColour === '6' || actualColour.includes('6')) {
                // 黄色或包含黄色 -> 叉形（×）
                topmarkFile = 'topmark_cross.png';
            } else if (actualColour === '7') {
                // 🩶 灰色灯体 -> 圆柱形（Cylinder）
                topmarkFile = 'topmark_cylinder.png';
            } else if (actualColour === '11') {
                // 黑色灯体 -> 圆柱形（Cylinder）
                topmarkFile = 'topmark_cylinder.png';
            } else if (actualColour === '12') {
                // 🟠 橙色灯体 -> 锥形（Cone）
                topmarkFile = 'topmark_cone.png';
            }
        }
    }
    
    // 🎨 新策略：不使用Canvas合成，而是返回多个ol.style.Style叠加
    // 这样可以避免CORS问题，OpenLayers会按顺序绘制多个图标
    
    const styles = [];
    
    // 1. 灯体层（底层，标准大小，作为基准）
    if (bodyFile) {
        styles.push(new ol.style.Style({
            image: new ol.style.Icon({
                src: `legend_out/lights/${bodyFile}`,
                scale: baseScale,
                anchor: [0.5, 0.5],
                anchorXUnits: 'fraction',
                anchorYUnits: 'fraction'
            })
        }));
    }
    
    // 2. 光芒层（中层，放大到0.7倍，放在灯体右下角，透明度0.8）
    if (flareFile) {
        styles.push(new ol.style.Style({
            image: new ol.style.Icon({
                src: `legend_out/lights/${flareFile}`,
                scale: baseScale * 0.7,  // 放大到0.7倍
                opacity: 0.8,
                anchor: [0.25, -0.08],  // 锚点更靠左上角，让光芒向右下偏移更多
                anchorXUnits: 'fraction',
                anchorYUnits: 'fraction'
            })
        }));
    }
    
    // 3. 顶标层（顶层，缩小0.6倍，放在灯体正上方）
    if (topmarkFile) {
        styles.push(new ol.style.Style({
            image: new ol.style.Icon({
                src: `legend_out/lights/${topmarkFile}`,
                scale: baseScale * 0.75,
                anchor: [0.30, 1.5],  // 锚点Y=1.5，让顶标的底部对齐到图标位置上方
                anchorXUnits: 'fraction',
                anchorYUnits: 'fraction'
            })
        }));
    }
    
    // 如果没有任何图层，返回默认黄色灯体
    if (styles.length === 0) {
        styles.push(new ol.style.Style({
            image: new ol.style.Icon({
                src: 'legend_out/lights/body_yellow.png',
                scale: baseScale,
                anchor: [0.5, 0.5],
                anchorXUnits: 'fraction',
                anchorYUnits: 'fraction'
            })
        }));
    }    
    return styles;
}

/**
 * 创建图层样式
 */
function createLayerStyle(layerId, layerConfig, currentScale) {
    // 比例尺优先级映射（常量）
    const SCALE_PRIORITY_ZINDEX = {
        '8000': 50000,
        '12000': 40000,
        '15000': 30000,
        '22000': 20000,
        '45000': 10000,
        '1210011': 0
    };
    
    // 锚地图层的最优比例尺映射
    const ANCHORAGE_OPTIMAL_SCALE = {
        14: '8000', 13: '8000', 12: '12000',
        11: '15000', 10: '22000', 9: '45000'
    };
    
    // 点状要素图层列表
    const POINT_LAYERS = [
        'lights_merged', 'bcncar_merged', 'boycar_merged', 'bcnisd_merged',
        'bcnlat_merged', 'bcnspp_merged', 'boyisd_merged', 'boylat_merged',
        'boysaw_merged', 'boyspp_merged', 'forstc_merged', 'pilbop_merged',
        'sistat_merged', 'litves_merged', 'topmar_merged',  // 🔥 已删除 sistaw_merged
        'uwtroc_merged', 'morfac_merged', 'rscsta_merged', 'rtpbcn_merged',
        'rdosta_merged', 'achbrt_merged', 'wrecks_merged'  // 🔥 obstrn_merged 有面要素，不应强制为点图层
    ];
    
    return function(feature, resolution) {
        const properties = feature.getProperties();
        const geometry = feature.getGeometry();
        const geometryType = geometry ? geometry.getType() : null;
        const currentZoom = map && map.getView() ? Math.round(map.getView().getZoom()) : 11;
        
        // 🎯 简化规则：zoom 14 时隐藏所有 22000 比例尺的点（面不受影响）
        if ((geometryType === 'Point' || geometryType === 'MultiPoint') && currentScale === '22000' && currentZoom === 14) {
            return null; // 隐藏 22000 的点
        }
        
        // ⭐ 核心逻辑：对于点状要素，执行两种隐藏检查
        if ((geometryType === 'Point' || geometryType === 'MultiPoint') && currentScale) {
            // 检查1：是否在特定类型的面上（如灯标在陆地上）
            if (shouldHidePointOnSpecificPolygon(feature, layerId, currentScale)) {
                // 该点在配置规则指定的面上，隐藏
                return null;
            }
            
            // 检查2：是否被更高精度比例尺的任意面要素覆盖
            if (shouldHidePointUnderHigherScalePolygon(feature, currentScale, currentZoom)) {
                // 该点被更高精度的面覆盖，隐藏
                return null;
            }
        }
        
        // 🎯 锚地图层优化：注释掉zoom级别过滤，让所有比例尺都显示（与交通分隔方案线一致）
        // if ((layerId === 'achare_merged' || layerId.includes('achare')) && currentScale) {
        //     const optimalScale = ANCHORAGE_OPTIMAL_SCALE[currentZoom] || '1210011';
        //     if (currentScale !== optimalScale) return null;
        // }
        
        // 非点要素（线、面）：通过 zIndex 自然覆盖，不隐藏
        
        // 根据缩放级别调整样式细节
        const strokeWidth = resolution < 50 ? 1 : resolution < 200 ? 0.8 : 0.5;
        
        // 获取图层配置中指定的颜色
        const color = layerConfig.color;
        
        // 特殊处理：水深点（SOUNDG）- 只显示深度数值，不显示点符号
        if (layerId === 'soundg_merged') {
            let depthValue = null;
            // 1) 优先从属性读取（不同数据源字段可能不同）
            depthValue = properties.DEPTH ?? properties.depth ?? properties.VALSOU ?? properties.VALDCO ?? null;
            
            // 2) 若属性没有，尝试从坐标Z读取（仅当为点或多点时）
            if ((depthValue === null || depthValue === undefined) && geometry && (geometryType === 'Point' || geometryType === 'MultiPoint')) {
                try {
                    const coords = geometry.getCoordinates();
                    if (geometryType === 'MultiPoint' && Array.isArray(coords) && coords.length > 0) {
                        const firstPoint = coords[0];
                        if (Array.isArray(firstPoint) && firstPoint.length >= 3 && typeof firstPoint[2] === 'number') {
                            depthValue = firstPoint[2];
                        }
                    } else if (geometryType === 'Point' && Array.isArray(coords) && coords.length >= 3) {
                        if (typeof coords[2] === 'number') {
                            depthValue = coords[2];
                        }
                    }
                } catch (e) {
                    // 忽略坐标解析错误
                }
            }
            
            if (depthValue === null || depthValue === undefined) {
                return [];
            }
            
            // 获取当前缩放级别，只在 zoom >= 8 时显示水深点标注
            const currentZoom = map && map.getView() ? map.getView().getZoom() : 0;
            if (currentZoom < 8) {
                return []; // zoom < 8 不显示水深点
            }
            
            const isNumber = typeof depthValue === 'number';
            function toSubscriptDigits(str) {
                const map = { '0':'₀','1':'₁','2':'₂','3':'₃','4':'₄','5':'₅','6':'₆','7':'₇','8':'₈','9':'₉' };
                return String(str).split('').map(ch => map[ch] || '').join('');
            }
            let displayText;
            if (isNumber) {
                if (Number.isInteger(depthValue)) {
                    displayText = String(depthValue);
                } else {
                    const fixed = depthValue.toFixed(1); // 保留一位小数用于下角标
                    const parts = fixed.split('.');
                    displayText = parts[0] + toSubscriptDigits(parts[1] || '');
                }
            } else {
                const num = parseFloat(String(depthValue));
                if (Number.isFinite(num)) {
                    if (Number.isInteger(num)) {
                        displayText = String(num);
                    } else {
                        const fixed = num.toFixed(1);
                        const parts = fixed.split('.');
                        displayText = parts[0] + toSubscriptDigits(parts[1] || '');
                    }
                } else {
                    displayText = String(depthValue);
                }
            }
            const fontSize = resolution < 20 ? 14 : resolution < 50 ? 12 : 11;
            
            return [new ol.style.Style({
                text: new ol.style.Text({
                    text: displayText,
                    font: `bold ${fontSize}px Arial`,
                    fill: new ol.style.Fill({ color: '#000080' }), // 深蓝
                    stroke: new ol.style.Stroke({ color: '#ffffff', width: 2.5 }),
                    placement: 'point',
                    textAlign: 'center',
                    textBaseline: 'middle'
                }),
                // 水深点文字设置最高优先级，确保在同层级中文字不被遮挡
                zIndex: 10000
            })];
        }
        
        // 点状要素处理
        if (geometryType === 'Point' || geometryType === 'MultiPoint' || POINT_LAYERS.includes(layerId)) {
            // 🔥 隐藏所有障碍物点要素（必须在最前面，避免被其他逻辑渲染）
            if (layerId === 'obstrn_merged' || layerId.includes('obstrn')) {
                return null; // 不显示障碍物点
            }
            
            const pointZIndex = SCALE_PRIORITY_ZINDEX[currentScale] || 1;
            
            // 灯标使用多层图标
            if (layerId === 'lights_merged' || layerId.includes('lights_merged')) {
                // 🔥 zoom级别过滤：只在zoom >= 10时显示
                if (currentZoom < 10) return null;
                
                const lightStyles = createLightIcon(properties, resolution, feature);
                if (lightStyles && lightStyles.length > 0) {
                    lightStyles.forEach((style, index) => {
                        style.setZIndex(pointZIndex + 200000 + index); // 🔥 最高优先级：200000，确保灯标在所有点图标之上
                    });
                    return lightStyles;
                }
            }
            
            // 🔥 特殊用途标（bcnspp_merged, boyspp_merged）使用白色灯体图标
            if (layerId === 'bcnspp_merged' || layerId.includes('bcnspp_merged') || 
                layerId === 'boyspp_merged' || layerId.includes('boyspp_merged')) {
                // 🔥 zoom级别过滤：只在zoom >= 10时显示
                if (currentZoom < 10) return null;
                
                const baseScale = resolution < 50 ? 1.0 : resolution < 200 ? 0.8 : 0.6; // 与灯标大小一致
                return [new ol.style.Style({
                    image: new ol.style.Icon({
                        src: 'legend_out/lights/body_white.png',
                        scale: baseScale,
                        anchor: [0.5, 0.5],
                        anchorXUnits: 'fraction',
                        anchorYUnits: 'fraction'
                    }),
                    zIndex: pointZIndex + 190000 // 🔥 优先级次于灯标（200000），但高于其他点图标
                })];
            }
            
            // 🔥 修复：如果点图层已配置图标替换，隐藏原始点的渲染
            const baseLayerType = layerId.replace(/_\d+$/, ''); // 去掉比例尺后缀
            const hasIconReplacement = POINT_ICON_REPLACEMENT_CONFIG.some(c => c.srcLayerId === baseLayerType);
            if (hasIconReplacement) {
                // 返回空样式，不显示原始点
                return null;
            }
            
            // 其他点状要素使用圆形符号
            // 🔥 提高点的 zIndex：在比例尺基础上 +5000，确保点永远在面图层之上
            const radius = resolution < 50 ? 6 : resolution < 200 ? 5 : 4;
            return [new ol.style.Style({
                image: new ol.style.Circle({
                    radius: radius,
                    fill: new ol.style.Fill({ color: color }),
                    stroke: new ol.style.Stroke({ color: '#ffffff', width: 1.5 })
                }),
                zIndex: pointZIndex + 5000 // 🔥 提高 5000，确保所有点（包括 bcnspp）在面之上
            })];
        }
        
        // 创建样式对象（用于线和多边形）
        const styleConfig = {
            stroke: new ol.style.Stroke({
                color: color,
                width: strokeWidth,
                lineDash: resolution < 100 ? undefined : [5, 5] // 远距离时使用虚线
            })
        };
        
        // 特殊处理：DEPARE 水深区图层 - 按距离陆地的顺序分4级着色
        if (layerId === 'depare_merged') {
            // 读取深度范围值（DRVAL1=最小深度, DRVAL2=最大深度）
            // 根据深度范围判断水深区所属级别
            const drval1 = properties.DRVAL1;
            const drval2 = properties.DRVAL2;
            
            let fillColor = '#EEF5FF'; // 默认第4级（最深）
            
            // 优先使用 DRVAL1 和 DRVAL2 的组合来判断
            if ((drval1 !== null && drval1 !== undefined) || (drval2 !== null && drval2 !== undefined)) {
                const d1 = Number(drval1);
                const d2 = Number(drval2);
                
                // 使用平均深度或最小深度来分级（优先用DRVAL1，没有则用平均值）
                let depthForClassify;
                if (Number.isFinite(d1) && Number.isFinite(d2)) {
                    // 两个值都有，使用平均值
                    depthForClassify = (d1 + d2) / 2;
                } else if (Number.isFinite(d1)) {
                    // 只有DRVAL1
                    depthForClassify = d1;
                } else if (Number.isFinite(d2)) {
                    // 只有DRVAL2
                    depthForClassify = d2;
                } else {
                    depthForClassify = null;
                }
                
                if (depthForClassify !== null) {
                    if (depthForClassify < 0) {
                        fillColor = '#96D1B1';
                    } else if (depthForClassify <= 10) {
                        fillColor = '#9BDBFF';
                    } else if (depthForClassify <= 20) {
                        fillColor = '#AAE5FB';
                    } else if (depthForClassify <= 30) {
                        fillColor = '#C8EDFF';
                    } else {
                        fillColor = '#EEF5FF';
                    }
                }
            }
            
            styleConfig.fill = new ol.style.Fill({ color: fillColor });
            styleConfig.stroke = new ol.style.Stroke({
                color: '#5DADE2', // 水深区边界使用蓝色
                width: 0.8
            });
        } else if (layerId === 'lndare_merged') {
            // 对于lndare图层，添加较淡的填充颜色
            styleConfig.fill = new ol.style.Fill({
                color: color + '80', // 使用原颜色但添加50%不透明度，显示陆地全貌但颜色淡一点
            });
        } else if (layerId === 'achare_merged' || layerId.includes('achare')) {
            const styles = [];
            styleConfig.zIndex = SCALE_PRIORITY_ZINDEX[currentScale] || 1;
            
            // 基础面样式：半透明填充，无边框
            styleConfig.stroke = null;
            styleConfig.fill = new ol.style.Fill({ color: 'rgba(171, 97, 146, 0.15)' });
            styles.push(new ol.style.Style(styleConfig));
            
            // 边界锚图标：沿多边形边界放置锚图标
            if (geometry && (geometryType === 'Polygon' || geometryType === 'MultiPolygon')) {
                const iconSpacing = resolution * 150;
                const iconScale = resolution < 50 ? 0.4 : resolution < 200 ? 0.3 : 0.2;
                
                const coordinates = geometryType === 'Polygon'
                    ? [geometry.getCoordinates()[0]]
                    : geometry.getCoordinates().map(poly => poly[0]);
                    
                    // 在每个环上放置锚图标
                    coordinates.forEach(ring => {
                        let totalLength = 0;
                        const segments = [];
                        
                        // 计算总长度和每段长度
                        for (let i = 0; i < ring.length - 1; i++) {
                            const dx = ring[i + 1][0] - ring[i][0];
                            const dy = ring[i + 1][1] - ring[i][1];
                            const segmentLength = Math.sqrt(dx * dx + dy * dy);
                            segments.push({ start: ring[i], end: ring[i + 1], length: segmentLength });
                            totalLength += segmentLength;
                        }
                        
                        // 计算需要放置的图标数量
                        const numIcons = Math.max(3, Math.floor(totalLength / iconSpacing));
                        const actualSpacing = totalLength / numIcons;
                        
                        // 沿边界放置图标
                        let accumulatedLength = actualSpacing / 2; // 从第一个间距的一半开始
                        let currentSegmentIndex = 0;
                        let remainingInSegment = segments[0].length;
                        
                        for (let i = 0; i < numIcons && currentSegmentIndex < segments.length; i++) {
                            // 找到当前位置应该在哪个线段上
                            while (accumulatedLength > remainingInSegment && currentSegmentIndex < segments.length - 1) {
                                accumulatedLength -= remainingInSegment;
                                currentSegmentIndex++;
                                remainingInSegment = segments[currentSegmentIndex].length;
                            }
                            
                            if (currentSegmentIndex < segments.length) {
                                const segment = segments[currentSegmentIndex];
                                const ratio = accumulatedLength / segment.length;
                                const iconCoord = [
                                    segment.start[0] + (segment.end[0] - segment.start[0]) * ratio,
                                    segment.start[1] + (segment.end[1] - segment.start[1]) * ratio
                                ];
                                
                                // 创建边界锚图标样式
                                const boundaryAnchorStyle = new ol.style.Style({
                                    geometry: new ol.geom.Point(iconCoord),
                                    image: new ol.style.Icon({
                                        src: 'legend_out/achare/anchorage.png',
                                        scale: iconScale,
                                        anchor: [0.5, 0.5],
                                        anchorXUnits: 'fraction',
                                        anchorYUnits: 'fraction'
                                    }),
                                    zIndex: styleConfig.zIndex + 5
                                });
                                styles.push(boundaryAnchorStyle);
                            }
                            
                            accumulatedLength += actualSpacing;
                        }
                    });
                    
                    // 3. 中心主锚标记 - 已迁移到 SymbolLayer 统一管理
                    // SymbolLayer 会自动为 achare_merged 生成中心图标
            }
            
            return styles;
        } else if (layerId === 'fairwy_merged' || layerId.includes('fairwy')) {
            // 🔥 航道图层只在zoom >= 10时显示
            if (currentZoom < 10) return null;
            
            // 航道使用默认样式处理（下面的通用逻辑）
        } else if (layerId === 'obstrn_merged' || layerId.includes('obstrn')) {
            // 障碍物图层：区分渔区和其他障碍物面
            
            // 🔥 隐藏所有障碍物点要素
            if (geometryType === 'Point' || geometryType === 'MultiPoint') {
                return null; // 不显示障碍物点
            }
            
            // 🔥 障碍物面和渔区面只在zoom >= 10时显示
            if (currentZoom < 10) return null;
            
            const catobs = properties.CATOBS || properties.catobs;
            if (geometryType === 'Polygon' || geometryType === 'MultiPolygon') {
                styleConfig.zIndex = SCALE_PRIORITY_ZINDEX[currentScale] || 1;
                styleConfig.fill = new ol.style.Fill({ color: 'rgba(0, 0, 0, 0)' }); // 完全透明填充
                
                if (catobs == 5) {
                    // 🐟 渔区：淡蓝色虚线边框，内部符号由 SymbolLayer 渲染
                    styleConfig.stroke = new ol.style.Stroke({ 
                        color: '#7AB0C8',  // 淡蓝色边框
                        width: 2,
                        lineDash: [8, 4] // 虚线：8像素实线，4像素空白
                    });
                } else {
                    // 其他障碍物面：深蓝色虚线边框，内部符号由 SymbolLayer 渲染
                    styleConfig.stroke = new ol.style.Stroke({ 
                        color: '#3A6D88',  // 深蓝色边框
                        width: 2,
                        lineDash: [8, 4] // 虚线：8像素实线，4像素空白
                    });
                }
                
                return [new ol.style.Style(styleConfig)];
            }
        } else if (layerId === 'tsslpt_merged' || layerId.includes('tsslpt') ||
                   layerId === 'tsezne_merged' || layerId.includes('tsezne') ||
                   layerId === 'tselne_merged' || layerId.includes('tselne') ||
                   layerId === 'tssbnd_merged' || layerId.includes('tssbnd')) {
            // 交通相关图层：只在zoom >= 10时显示
            if (currentZoom < 10) return null;
            
            // 交通分隔方案线：仅渲染边框与透明填充；箭头统一由 ArrowLayer 渲染
            styleConfig.zIndex = SCALE_PRIORITY_ZINDEX[currentScale] || 1;
            styleConfig.stroke = new ol.style.Stroke({ 
                color: color, 
                width: 2,
                lineDash: [10, 5] // 虚线：10像素实线，5像素空白
            });
            styleConfig.fill = new ol.style.Fill({ color: 'rgba(0, 0, 0, 0)' });
            return [new ol.style.Style(styleConfig)];
        } else if (layerId === 'resare_merged' || layerId.includes('resare')) {
            // 🚫 限制区：删除边框，只用T型标记（由 RestrictTicksLayer 渲染）
            styleConfig.zIndex = SCALE_PRIORITY_ZINDEX[currentScale] || 1;
            
            // 不渲染边框，只保留透明填充（便于点击等交互）
            styleConfig.stroke = null;
            styleConfig.fill = new ol.style.Fill({ color: 'rgba(0, 0, 0, 0)' }); // 完全透明
            return [new ol.style.Style(styleConfig)];
        } else if (layerId === 'prcare_merged' || layerId.includes('prcare')) {
            // 戒备区：只在zoom >= 10时显示
            if (currentZoom < 10) return null;
            
            // 戒备区：虚线边框 + 半透明填充；中心图标由 SymbolLayer 渲染
            styleConfig.zIndex = SCALE_PRIORITY_ZINDEX[currentScale] || 1;
            styleConfig.stroke = new ol.style.Stroke({ 
                color: color, 
                width: 2,
                lineDash: [10, 5] // 虚线：10像素实线，5像素空白
            });
            // 半透明填充（20%不透明度），保持警戒感但不遮挡底图
            const r = parseInt(color.slice(1,3), 16);
            const g = parseInt(color.slice(3,5), 16);
            const b = parseInt(color.slice(5,7), 16);
            styleConfig.fill = new ol.style.Fill({ color: `rgba(${r}, ${g}, ${b}, 0.2)` });
            return [new ol.style.Style(styleConfig)];
        } else {
            // 其他图层使用默认填充
            styleConfig.fill = new ol.style.Fill({
                color: color + '26', // 添加30%不透明度 (十六进制26表示约15%的不透明度)
            });
        }
        
        // 等深线图层：显示深度标签
        if (layerId === 'depcnt_merged') {
            let depthValue = properties.VALDCO;
            let tileId = '未知';
            
            // 获取瓦片坐标用于显示（仅在SHOW_TILE_IDS开关打开时使用）
            if (SHOW_TILE_IDS && geometry) {
                try {
                    const extent = geometry.getExtent();
                    const center = ol.extent.getCenter(extent);
                    const depthContourLayer = allLayers['depcnt_merged'];
                    if (depthContourLayer && depthContourLayer.getSource) {
                        const source = depthContourLayer.getSource();
                        if (source && source.getTileGrid) {
                            const tileGrid = source.getTileGrid();
                            const tileCoordinate = tileGrid.getTileCoordForCoordAndResolution(center, map.getView().getResolution());
                            if (tileCoordinate && tileCoordinate.length >= 3) {
                                tileId = `${tileCoordinate[0]}_${tileCoordinate[1]}_${tileCoordinate[2]}`;
                            }
                        }
                    }
                } catch (e) {}
            }
            
            // 过滤深度值为0的等深线
            if (depthValue !== null && depthValue !== undefined && Number(depthValue) === 0) {
                return [];
            }
            
            const styles = [];
            const lineZIndex = SCALE_PRIORITY_ZINDEX[currentScale] || 1;
            
            styles.push(new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color: color,
                    width: strokeWidth,
                    lineDash: resolution < 100 ? undefined : [5, 5]
                }),
                zIndex: lineZIndex
            }));
            
            // 显示深度标签（zoom 9-10）
            if (depthValue !== null && SHOW_DEPCNT_LABELS && currentZoom >= 9 && currentZoom <= 10) {
                const displayText = typeof depthValue === 'number'
                    ? Math.round(depthValue).toString()
                    : depthValue.toString();
                
                styles.push(new ol.style.Style({
                    text: new ol.style.Text({
                        text: displayText,
                        font: 'bold 14px Arial',
                        fill: new ol.style.Fill({ color: '#5A6F79' }),
                        stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 }),
                        placement: 'line',
                        maxAngle: 0.5,
                        repeat: 800,
                        textAlign: 'center',
                        textBaseline: 'middle'
                    }),
                    zIndex: lineZIndex + 100
                }));
                
                // 瓦片序号标签（调试用）
                if (SHOW_TILE_IDS) {
                    styles.push(new ol.style.Style({
                        text: new ol.style.Text({
                            text: tileId.toString(),
                            font: 'bold 16px Arial',
                            fill: new ol.style.Fill({ color: '#FF0000' }),
                            stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 }),
                            placement: 'point',
                            offsetY: -30,
                            textAlign: 'center',
                            textBaseline: 'middle'
                        })
                    }));
                }
            }
            
            return styles;
        }
        
        // 默认样式
        styleConfig.zIndex = SCALE_PRIORITY_ZINDEX[currentScale] || 1;
        return [new ol.style.Style(styleConfig)];
    };
}

/**
 * 初始化信息弹窗
 */
function initInfoPopup() {
    // 创建弹窗元素
    const container = document.createElement('div');
    container.className = 'custom-popup';
    container.style.display = 'none';
    
    // 创建弹窗内容
    const content = document.createElement('div');
    content.className = 'custom-popup-content';
    container.appendChild(content);
    
    // 创建关闭按钮
    const closer = document.createElement('button');
    closer.className = 'custom-popup-closer';
    closer.innerHTML = '&times;';
    container.appendChild(closer);
    
    // 添加到地图容器
    document.getElementById('map-container').appendChild(container);
    
    // 创建覆盖层
    const infoPopup = new ol.Overlay({
        element: container, 
        autoPan: false,
        autoPanAnimation: {
            duration: 250
        }
    });
    
    // 添加到地图
    map.addOverlay(infoPopup);
    
    // 关闭按钮事件
    closer.addEventListener('click', function() {
        infoPopup.setPosition(undefined);
        container.style.display = 'none';
    });
    
    // 地图点击事件 - 点击其他区域关闭弹窗
    map.on('click', function(evt) {
        // 检查点击位置是否在弹窗上或弹窗附近，不在才关闭
        if (!container.contains(evt.originalEvent.target)) {
            // 检查是否点击了地图上的要素
            const features = map.getFeaturesAtPixel(evt.pixel);
            if (!features || features.length === 0) {
                infoPopup.setPosition(undefined);
                container.style.display = 'none';
            }
        }
    });
    
    // 添加交互来显示弹窗
    const select = new ol.interaction.Select({
        condition: function(mapBrowserEvent) {
            // 允许鼠标悬停时选择要素，显示信息，但不调整地图视图
            return ol.events.condition.pointerMove(mapBrowserEvent);
        },
        layers: function(layer) {
            // 监听船舶轨迹图层、轨迹播放图层和报警标记图层
            return layer === allLayers['vessel_trajectory'] || layer === allLayers['playback_layer'] || layer === allLayers['alert_markers'];
        },
        style: function(feature) {
            // 保持原样式，但增加安全检查，如果feature.getStyle()返回undefined则应用默认样式
            const originalStyle = feature.getStyle();
            if (originalStyle) {
                return originalStyle;
            }
            // 如果没有原始样式，返回一个默认样式，确保要素不会消失
            if (feature.getGeometry() instanceof ol.geom.LineString) {
                // 为轨迹线设置默认样式
                const shipType = feature.get('ship_type') || 'default';
                const color = SHIP_TYPE_COLORS[shipType] || SHIP_TYPE_COLORS.default;
                
                if (feature.get('isPredictedTrajectory')) {
                    // 预定轨迹使用虚线样式
                    return new ol.style.Style({
                        stroke: new ol.style.Stroke({
                            color: color,
                            width: 3,
                            lineDash: [5, 5] // 虚线样式
                        }),
                        zIndex: 400
                    });
                } else if (feature.get('isTrajectoryLine')) {
                    // 已走轨迹使用实线样式
                    return new ol.style.Style({
                        stroke: new ol.style.Stroke({
                            color: color,
                            width: 3
                            // 实线，不设置lineDash参数
                        }),
                        zIndex: 500
                    });
                }
            }
            // 为点要素设置默认样式
            if (feature.getGeometry() instanceof ol.geom.Point) {
                const isCurrentPoint = feature.get('isCurrentPoint') || false;
                const shipType = feature.get('ship_type') || 'default';
                const color = SHIP_TYPE_COLORS[shipType] || SHIP_TYPE_COLORS.default;
                
                return new ol.style.Style({
                    // 创建船舶SVG图标
                    image: new ol.style.Icon({
                        src: `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M12,2 L14,8 L21,9 L16,14 L18,22 L12,18 L6,22 L8,14 L3,9 L10,8 Z' fill='${color.replace('#', '%23')}' stroke='%23ffffff' stroke-width='${isCurrentPoint ? 2 : 1}'/%3E%3C/svg%3E`,
                        scale: isCurrentPoint ? 1.2 : 0.8,
                        anchor: [0.5, 0.5],
                        anchorXUnits: 'fraction',
                        anchorYUnits: 'fraction'
                    }),
                    zIndex: isCurrentPoint ? 1000 : 1
                });
            }
            // 如果都不匹配，返回null使用默认样式
            return null;
        }
    });
    
    map.addInteraction(select);
    
    // 监听选择变化事件
    select.on('select', function(e) {
        if (e.selected.length > 0) {
            const feature = e.selected[0];
            const geometry = feature.getGeometry();
            let coordinate;
            
            // 根据几何类型获取坐标
            if (geometry instanceof ol.geom.Point) {
                coordinate = geometry.getCoordinates();
            } else if (geometry instanceof ol.geom.LineString) {
                // 对于轨迹线，使用中间点的坐标
                const points = geometry.getCoordinates();
                coordinate = points[Math.floor(points.length / 2)];
            } else {
                coordinate = geometry.getCoordinates();
            }
            
            // 构建弹窗内容
            let popupContent = '';
            const properties = feature.getProperties();
            
            // 检查是否是报警标记
            if (properties.alert_id) {
                popupContent += `<h4>报警信息</h4>`;
                popupContent += `<p><strong>报警ID:</strong> ${properties.alert_id}</p>`;
                if (properties.mmsi) {
                    popupContent += `<p><strong>MMSI:</strong> ${properties.mmsi}</p>`;
                }
                if (properties.alert_type) {
                    popupContent += `<p><strong>报警类型:</strong> ${properties.alert_type}</p>`;
                }
                if (properties.title) {
                    popupContent += `<p><strong>报警标题:</strong> ${properties.title}</p>`;
                }
                if (properties.timestamp) {
                    popupContent += `<p><strong>报警时间:</strong> ${formatDateTime(properties.timestamp)}</p>`;
                }
                if (properties.is_acknowledged !== undefined) {
                    popupContent += `<p><strong>处理状态:</strong> ${properties.is_acknowledged ? '已处理' : '未处理'}</p>`;
                }
                // 添加位置信息
                if (geometry instanceof ol.geom.Point && coordinate.length === 2) {
                    const lonlat = ol.proj.toLonLat(coordinate);
                    popupContent += `<p><strong>位置:</strong> ${lonlat[1].toFixed(6)}, ${lonlat[0].toFixed(6)}</p>`;
                }
            } else if (properties.isTrajectoryLine) {
                popupContent += `<h4>轨迹线信息</h4>`;
            } else {
                popupContent += `<h4>${properties.isCurrentPoint ? '当前位置' : '历史位置'}</h4>`;
            }
            
            if (properties.mmsi) {
                popupContent += `<p><strong>MMSI:</strong> ${properties.mmsi}</p>`;
            }
            
            if (properties.vessel_name) {
                popupContent += `<p><strong>船名:</strong> ${properties.vessel_name}</p>`;
            }
            
            if (properties.ship_type) {
                const shipTypeName = SHIP_TYPE_NAMES[properties.ship_type] || '未知类型';
                popupContent += `<p><strong>船舶类型:</strong> ${shipTypeName}</p>`;
            }
            
            if (properties.timestamp) {
                popupContent += `<p><strong>时间:</strong> ${formatDateTime(properties.timestamp)}</p>`;
            }
            
            // 处理位置信息
            if (properties.longitude !== undefined && properties.latitude !== undefined) {
                popupContent += `<p><strong>位置:</strong> ${properties.latitude.toFixed(6)}, ${properties.longitude.toFixed(6)}</p>`;
            } else if (geometry instanceof ol.geom.Point && coordinate.length === 2) {
                const lonlat2 = ol.proj.toLonLat(coordinate);
                popupContent += `<p><strong>位置:</strong> ${lonlat2[1].toFixed(6)}, ${lonlat2[0].toFixed(6)}</p>`;
            } else if (geometry instanceof ol.geom.LineString) {
                const points = geometry.getCoordinates();
                if (points.length >= 2) {
                    const p1 = ol.proj.toLonLat(points[0]);
                    const p2 = ol.proj.toLonLat(points[points.length-1]);
                    popupContent += `<p><strong>起点:</strong> ${p1[1].toFixed(6)}, ${p1[0].toFixed(6)}</p>`;
                    popupContent += `<p><strong>终点:</strong> ${p2[1].toFixed(6)}, ${p2[0].toFixed(6)}</p>`;
                }
            }
            
            if (properties.sog !== undefined && properties.sog !== 0) {
                popupContent += `<p><strong>航速:</strong> ${properties.sog} kn</p>`;
            }
            
            if (properties.cog !== undefined && properties.cog !== 0) {
                popupContent += `<p><strong>航向:</strong> ${properties.cog}°</p>`;
            }
            
            if (properties.heading !== undefined && properties.heading !== 0) {
                popupContent += `<p><strong>船首向:</strong> ${properties.heading}°</p>`;
            }
            
            if (properties.isLatestPoint !== undefined) {
                popupContent += `<p><strong>状态:</strong> ${properties.isLatestPoint ? '最新位置' : '历史位置'}</p>`;
            } else if (properties.isCurrentPoint !== undefined) {
                popupContent += `<p><strong>状态:</strong> ${properties.isCurrentPoint ? '播放当前点' : '播放历史点'}</p>`;
            }
            
            // 设置弹窗内容和位置
            content.innerHTML = popupContent;
            infoPopup.setPosition(coordinate);
            container.style.display = 'block';
        } else {
            infoPopup.setPosition(undefined);
            container.style.display = 'none';
        }
    });
    
    return infoPopup;
}

/**
 * 通用中心点图标渲染系统（方案A：后端预计算中心点）
 * 直接渲染后端预生成的点图层，每个面对应一个点，天然"一面一个"
 * 不受瓦片切割影响，性能最佳
 */
function createCenterIconLayers(map, allLayers, layerConfigurations, layerConfigurations2) {
    // 配置需要渲染中心点图标的图层
    // 假设后端已为每个面图层生成对应的点图层（如 tsslpt_merged → tsslpt_centroids）
    const centerIconConfigs = [
        {
            pointLayerId: 'tsslpt_centroids',      // 后端预生成的点图层ID
            iconPath: 'legend_out/tse_/tsslpt.png',
            displayName: '交通分隔方案线箭头',
            baseScale: 0.5,
            bearingField: 'bearing'                // 点图层中存储旋转角度的字段
        }
        // 后续可以在这里添加其他需要中心图标的图层配置
    ];
    
    // 从属性中提取旋转角度
    function getRotationFromFeature(feature, bearingField) {
        const props = feature.getProperties() || {};
        
        // 优先使用指定的 bearing 字段
        if (props[bearingField] != null) {
            return Number(props[bearingField]);
        }
        
        // 备用字段
        if (props.BEARING_RENDER_DEG != null) {
            return Number(props.BEARING_RENDER_DEG);
        }
        if (props.bearing_render_deg != null) {
            return Number(props.bearing_render_deg);
        }
        if (props.ORIENT != null || props.orient != null) {
            const orient = Number(props.ORIENT ?? props.orient);
            return (360 - orient) % 360;
        }
        
        return 0;
    }
    
    centerIconConfigs.forEach(config => {
        const scales = ['1210011', '8000', '12000', '15000', '22000', '45000'];
        
        scales.forEach(scale => {
            const pointLayerKey = `${config.pointLayerId}_${scale}`;
            
            // 检查是否已经在图层配置中（如果后端已生成点图层，应该在配置中）
            const isInConfig = [...layerConfigurations, ...layerConfigurations2].some(
                cfg => cfg.id === config.pointLayerId
            );
            
            if (!isInConfig) {
                // 如果配置中没有这个点图层，需要手动添加
                // 这种情况下，我们创建一个矢量瓦片图层来加载后端的点数据
                const TILE_SERVER_URL = "http://192.168.248.200:8080/data/";
                const pointLayerName = config.pointLayerId.replace('_merged', '').toLowerCase();
                
                // 创建矢量瓦片源
                const vectorTileSource = new ol.source.VectorTile({
                    format: new ol.format.MVT(),
                    url: `${TILE_SERVER_URL}${scale}_${pointLayerName}/{z}/{x}/{y}.pbf`,
                    maxZoom: 14
                });
                
                // 创建矢量瓦片图层（点图层）
                const pointLayer = new ol.layer.VectorTile({
                    source: vectorTileSource,
                    declutter: true, // 避免图标重叠
                    style: (feature, resolution) => {
                        const rotDeg = getRotationFromFeature(feature, config.bearingField);
                        const scale = resolution < 50 ? config.baseScale : 
                                    (resolution < 200 ? config.baseScale * 0.8 : config.baseScale * 0.6);
                        
                        return new ol.style.Style({
                            image: new ol.style.Icon({
                                src: config.iconPath,
                                rotation: -rotDeg * Math.PI / 180, // OpenLayers 顺时针为负
                                anchor: [0.5, 0.5],
                                anchorXUnits: 'fraction',
                                anchorYUnits: 'fraction',
                                scale: scale
                            }),
                            zIndex: 60000
                        });
                    },
                    visible: true, // 默认显示
                    zIndex: 60000,
                    minZoom: scale === '1210011' ? 0 : 9,
                    maxZoom: 14
                });
                
                pointLayer.set('id', pointLayerKey);
                pointLayer.set('layerName', config.displayName);
                pointLayer.set('scale', scale);
                
                map.addLayer(pointLayer);
                allLayers[pointLayerKey] = pointLayer;
            }
        });
    });
}

/**
 * 创建并初始化地图
 * @param {string} id - 地图容器的ID
 * @returns {ol.Map} - 地图对象
 */
function renderMap(id) {

    // 创建基础图层数组
    const layers = [];
    
    // 根据USE_BASE_MAP开关决定是否添加底图
    if (USE_BASE_MAP) {
        // 底图图层
        layers.push(new ol.layer.Tile({
            source: new ol.source.OSM({
                // 使用阿里云的瓦片服务作为底图
                url: "https://mapz.oss-cn-beijing.aliyuncs.com/{z}/{y}/{x}.png"
                //url:"http://121.196.237.175:63688/api/depcnt/tiles/{z}/{x}/{y}.pbf"
            }),
            zIndex: 0
        }));
    }

    // 为每个图层创建数据源和图层对象
    // 合并两个配置的所有唯一图层ID，确保所有图层都能被创建
    const allLayerIds = new Set();
    layerConfigurations.forEach(c => allLayerIds.add(c.id));
    layerConfigurations2.forEach(c => allLayerIds.add(c.id));
    const mergedConfigs = Array.from(allLayerIds).map(id => {
        const baseConfig = layerConfigurations.find(c => c.id === id);
        const nonBaseConfig = layerConfigurations2.find(c => c.id === id);
        // 优先使用底图配置作为基础（name、color等）
        return baseConfig || nonBaseConfig;
    }).filter(c => c !== undefined);
    
    mergedConfigs.forEach((layerConfig, index) => {
        // 如果是LNDARE图层且SHOW_LNDARE为false，则跳过创建和添加
        if (layerConfig.id === 'lndare_merged' && !SHOW_LNDARE) {
            return;
        }
        
        let layer;
        
        // 特殊处理城市标注图层（支持基于zoom级别的显示控制）
        // 显示规则：zoom ≤ 4 只显示北京；zoom 5-6 显示所有城市；zoom ≥ 7 不显示北京
        if (layerConfig.id === 'cities_layer') {
            const features = citiesData.map(city => {
                const feature = new ol.Feature({
                    geometry: new ol.geom.Point(ol.proj.fromLonLat([city.lon, city.lat])),
                    name: city.name,
                    remark: city.remark,
                    type: 'city',
                    isCapital: city.isCapital || false  // 标记是否为首都
                });
                return feature;
            });
            
            const vectorSource = new ol.source.Vector({
                features: features
            });
            
            layer = new ol.layer.Vector({
                source: vectorSource,
                style: function(feature) {
                    // 获取当前zoom级别
                    const view = map ? map.getView() : null;
                    if (!view) return null;
                    const zoom = Math.round(view.getZoom());
                    
                    // 获取城市属性
                    const cityName = feature.get('name');
                    const isCapital = feature.get('isCapital');
                    
                    // 🎯 城市显示规则
                    if (zoom <= 4) {
                        // zoom ≤ 4: 只显示北京
                        if (!isCapital) return null;
                    } else if (zoom >= 7) {
                        // zoom ≥ 7: 不显示北京
                        if (isCapital) return null;
                    }
                    // zoom 5-6: 显示所有城市（不过滤）
                    
                    // 根据是否为首都调整样式（北京显示更醒目）
                    const radius = isCapital ? 6 : 4;
                    const fontSize = isCapital ? '16px' : '14px';
                    const fontWeight = isCapital ? 'bold' : 'bold';
                    const textColor = isCapital ? '#D32F2F' : '#000000';  // 北京用红色
                    
                    return new ol.style.Style({
                        image: new ol.style.Circle({
                            radius: radius,
                            fill: new ol.style.Fill({ color: isCapital ? '#D32F2F' : layerConfig.color }),
                            stroke: new ol.style.Stroke({ color: '#ffffff', width: 1.5 })
                        }),
                        text: new ol.style.Text({
                            text: feature.get('name'),
                            font: `${fontWeight} ${fontSize} Arial`,
                            fill: new ol.style.Fill({ color: textColor }),
                            stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 }),
                            offsetY: -12,  // 调整文字位置
                            textAlign: 'center',
                            textBaseline: 'bottom'
                        }),
                        zIndex: isCapital ? 11000 : 10000  // 北京显示在最上层
                    });
                },
                minZoom: 0,
                maxZoom: 10,  // 只在zoom ≤ 10时显示
                visible: true,
                zIndex: 2000,
                declutter: true  // 启用文字防遮挡
            });
            
            layer.set('id', layerConfig.id);
            layer.set('layerName', layerConfig.name);
            allLayers[layerConfig.id] = layer;
            layers.push(layer);
            return;
        }
        
        // 特殊处理岛屿标注图层（zoom 8-10显示）
        if (layerConfig.id === 'islands_layer') {
            const features = islandsData.map(island => {
                const feature = new ol.Feature({
                    geometry: new ol.geom.Point(ol.proj.fromLonLat([island.lon, island.lat])),
                    name: island.name,
                    remark: island.remark,
                    type: 'island'
                });
                return feature;
            });
            
            const vectorSource = new ol.source.Vector({
                features: features
            });
            
            layer = new ol.layer.Vector({
                source: vectorSource,
                style: function(feature) {
                    return new ol.style.Style({
                        // 岛屿不显示点，只显示文字
                        text: new ol.style.Text({
                            text: feature.get('name'),
                            font: '12px Arial',
                            fill: new ol.style.Fill({ color: layerConfig.color }),
                            stroke: new ol.style.Stroke({ color: '#ffffff', width: 2.5 }),
                            offsetY: 0,  // 文字居中显示
                            textAlign: 'center',
                            textBaseline: 'middle'
                        }),
                        zIndex: 10000  // 最高优先级
                    });
                },
                minZoom: 8,
                maxZoom: 10,  // 在zoom 8-10范围内显示
                visible: true,
                zIndex: 2000,
                declutter: true  // 启用文字防遮挡
            });
            
            layer.set('id', layerConfig.id);
            layer.set('layerName', layerConfig.name);
            allLayers[layerConfig.id] = layer;
            layers.push(layer);
            return;
        }
        
        // 特殊处理船舶轨迹图层
        if (layerConfig.id === 'vessel_trajectory') {
            // 创建矢量数据源（不使用瓦片）
            const vectorSource = new ol.source.Vector({
                features: []
            });
            
            // 创建船舶轨迹图层
            layer = new ol.layer.Vector({
                source: vectorSource,
                zIndex: 1000,  // 确保船舶轨迹图层显示在所有海图图层之上
                visible: false, // 默认隐藏
                style: createLayerStyle(layerConfig.id, layerConfig, 'vessel')
            });
            
            // 设置图层的id属性，方便后续识别
            layer.set('id', layerConfig.id);
            layer.set('layerName', layerConfig.name || layerConfig.id);
        } else {
            // 定义瓦片服务器基础URL
            const TILE_SERVER_URL = "http://192.168.248.200:8080/data/";
            
            // 定义多比例尺配置 - 根据新的tileserver数据源配置更新
            // 瓦片数据源使用tippecanoe生成，格式如: tippecanoe -o ACHARE_merged.mbtiles -Z 10 -z 13 ACHARE.geojson
            // 所有瓦片服务器identifier格式统一为: {scale}_{layername}_merged
            const scales = [
                { scale: '1210011', minZoom: 0, maxZoom: 14 },  // 1210011比例尺: 底图数据（全范围显示）
                { scale: '8000', minZoom: 13, maxZoom: 14 },    // 8000比例尺: 在11-14缩放级别显示
                { scale: '12000', minZoom: 12, maxZoom: 14 },   // 12000比例尺: 在11-14缩放级别显示
                { scale: '15000', minZoom: 11, maxZoom: 14 },   // 15000比例尺: 在11-14缩放级别显示
                { scale: '22000', minZoom: 10, maxZoom: 14 },   // 22000比例尺: 在11-14缩放级别显示
                { scale: '45000', minZoom: 9, maxZoom: 14 }    // 45000比例尺: 在10-14缩放级别显示
            ];
            
            // 获取不带 _merged 后缀的基础图层名称（用于URL）
            // 根据TileServer配置，identifier格式为：50000_achare（小写）
            const layerName = layerConfig.id.replace('_merged', '').toLowerCase();

            // 结合 tileserver 的实际键名做重映射
            // 规则：
            // - HARBARE 在 tileserver 中使用 HRBARE（全部比例尺）
            // - DEPARE 在 15000 比例尺使用 depare_temp
            function remapLayerNameForScale(scaleStr, baseName) {
                // 全尺度别名映射
                const ALWAYS_ALIASES = {
                    'harbare': 'hrbare'
                };
                if (ALWAYS_ALIASES[baseName]) return ALWAYS_ALIASES[baseName];

                // 按比例尺的专门重映射
               
                
                return baseName;
            }
                        
            // 为每个比例尺创建图层（支持单比例尺开关）
            // 1210011 使用 layerConfigurations，其他比例尺使用 layerConfigurations2
            (USE_MULTI_SCALES ? scales : [{ scale: '1210011', minZoom: 0, maxZoom: 14 }]).forEach((scaleConfig, scaleIndex) => {
                // 根据比例尺选择配置：1210011 用原配置，其他用 layerConfigurations2
                const isBaseScale = scaleConfig.scale === '1210011';
                const activeConfig = isBaseScale ? layerConfig : layerConfigurations2.find(c => c.id === layerConfig.id);
                
                // 如果在对应配置中找不到该图层，跳过
                if (!activeConfig) {
                    return;
                }
                
                const remappedName = remapLayerNameForScale(scaleConfig.scale, layerName);
                // 所有比例尺都使用统一的标识符格式: {scale}_{layername}_merged
                const scaleLayerId = `${scaleConfig.scale}_${remappedName}_merged`;                
                // 创建MVT格式对象
                const mvtFormat = new ol.format.MVT({
                    featureClass: ol.Feature
                });
                
                // 创建瓦片网格
                const tileGrid = ol.tilegrid.createXYZ({
                    maxZoom: 14,
                    minZoom: 0,
                    tileSize: 512
                });
                
                // 创建矢量瓦片数据源
                const vectorTileSource = new ol.source.VectorTile({
                    format: mvtFormat,
                    projection: 'EPSG:3857',
                    cacheSize: 0,
                    maxZoom: 14,  // 全局最大zoom，在tileLoadFunction中根据比例尺过滤
                    minZoom: 0,   // 全局最小zoom
                    tileGrid: tileGrid,
                    // 提供URL模板（必需，用于触发瓦片加载）
                    url: `${TILE_SERVER_URL}${scaleLayerId}/{z}/{x}/{y}.pbf`,
                    // 瓦片加载函数 - 确保OpenLayers的zoom级别与TileServer的层级一致
                    tileLoadFunction: function(tile, url) {
                        const tileCoord = tile.getTileCoord();
                        const zoom = tileCoord[0];
                        const x = tileCoord[1];
                        const y = tileCoord[2];
                        
                        // 重要：确保比例尺的缩放级别范围正确匹配
                        if (zoom < scaleConfig.minZoom || zoom > scaleConfig.maxZoom) {
                            tile.setFeatures([]);
                            return;
                        }
                                                
                        // 关键点：构建与TileServer GL完全匹配的URL格式
                        // 检查OpenLayers的zoom与TileServer的层级是否一致
                        // 注意：根据TileServer GL的标准配置，层级索引应该是一致的，不需要转换
                        const tileServerZoom = zoom; // 直接使用OpenLayers的zoom级别
                        
                        // 构建正确的URL - 使用与TileServer GL完全一致的参数顺序
                        const tileUrl = `${TILE_SERVER_URL}${scaleLayerId}/${tileServerZoom}/${x}/${y}.pbf`;  
                        // 优化缓存策略：使用适当的缓存时间，提高性能
                        // 仅在开发模式或需要强制刷新时添加时间戳
                        const CACHE_ENABLED = true; // 控制是否启用缓存
                        const CACHE_DURATION_SECONDS = 3600; // 缓存1小时
                        
                        let finalUrl = tileUrl;
                        if (!CACHE_ENABLED) {
                            finalUrl = tileUrl + '?_=' + Date.now();
                        }                        
                        fetch(finalUrl, {
                            cache: CACHE_ENABLED ? 'default' : 'no-store',
                            headers: CACHE_ENABLED ? {
                                'Cache-Control': `max-age=${CACHE_DURATION_SECONDS}, public`,
                            } : {
                                'Cache-Control': 'no-cache, no-store, must-revalidate',
                                'Pragma': 'no-cache',
                                'Expires': '0'
                            }
                        })
                        .then(function(response) {
                            if (!response.ok) {
                                throw new Error(`HTTP error! status: ${response.status}`);
                            }
                            return response.arrayBuffer();
                        })
                        .then(function(arrayBuffer) {
                            const extent = tileGrid.getTileCoordExtent(tileCoord);
                            const features = mvtFormat.readFeatures(arrayBuffer, {
                                extent: extent,
                                featureProjection: 'EPSG:3857'
                            });
                            tile.setFeatures(features);
                        })
                        .catch(function(error) {
                            tile.setState(3);
                        });
                    }
                });


                // 默认显示等深线和海岸线等重要基础图层
                // 1210011底图图层默认显示列表
const defaultVisibleLayers_Base = ['depcnt_merged', 'coalne_merged', 'fairwy_merged', 'depare_merged', 'lndare_merged', 'lights_merged', 'obstrn_merged', 'wrecks_merged', 'soundg_merged', 'achare_merged', 'tsslpt_merged','resare_merged','tsezne_merged','tselne_merged','tssbnd_merged','prcare_merged','rivers_merged','bcnspp_merged'];  // 🔥 已删除 sistaw_merged
                // 非底图（8000-45000）默认显示列表
                const defaultVisibleLayers_NonBase = ['achare_merged', 'depare_merged', 'lndare_merged', 'lights_merged', 'obstrn_merged', 'wrecks_merged', 'fairway_merged', 'seaare_merged', 'tsslpt_merged', 'resare_merged', 'prcare_merged'];
                
                // 根据比例尺选择默认可见性列表
                const defaultVisibleLayers = isBaseScale ? defaultVisibleLayers_Base : defaultVisibleLayers_NonBase;
                const isVisible = defaultVisibleLayers.includes(layerConfig.id);                
                // 比例尺优先级：8000（最详细，zIndex最高） > 12000 > 15000 > 22000 > 45000 > 1210011（底图，zIndex最低）
                // 关键：比例尺之间的zIndex差距要远大于同一比例尺内不同图层的差距
                // 根据比例尺值直接映射 zIndex 基数（数值越小=越详细=zIndex越高）
                // 使用更大的zIndex差距（10000为单位），确保比例尺优先级绝对正确
                const scaleZIndexMap = {
                    '1210011': 0,      // 底图最低：0-99
                    '45000': 10000,    // 45000：10000-10099
                    '22000': 20000,    // 22000：20000-20099
                    '15000': 30000,    // 15000：30000-30099
                    '12000': 40000,    // 12000：40000-40099
                    '8000': 50000      // 8000最高：50000-50099
                };
                const scaleBaseZIndex = scaleZIndexMap[scaleConfig.scale] || 0;
                
                // 同比例尺内的图层微调（0-99之间，确保不超出比例尺间隔）
                const layerOffset = Math.min(index, 99);
                
                const isBoundaryLayer = ['coalne_merged', 'admare_merged', 'ctsare_merged'].includes(layerConfig.id);
                const isAnchorageLayer = layerConfig.id === 'achare_merged' || layerConfig.id.includes('achare');
                // 边界图层在各自比例尺范围内zIndex最高，锚地图层次之（确保边框不被其他面覆盖），普通图层按index排列
                const zIndex = isBoundaryLayer ? scaleBaseZIndex + 90 : 
                              isAnchorageLayer ? scaleBaseZIndex + 85 : 
                              scaleBaseZIndex + layerOffset;
            
            // 灯标图层特殊处理：禁用declutter，允许多个灯标在同一位置显示
            // 🔥 修复：严格匹配 lights_merged，避免误判其他包含 "lights" 的图层
            const isLightsLayer = layerConfig.id === 'lights_merged' || layerConfig.id.includes('lights_merged');
            
            if (isLightsLayer) {
            }
            
            // 🔥 等深线图层特殊处理：只在zoom 9-10显示
            const isDepthContourLayer = layerConfig.id === 'depcnt_merged';
            const layerMinZoom = isDepthContourLayer && scaleConfig.scale === '1210011' ? 9 : scaleConfig.minZoom;
            const layerMaxZoom = isDepthContourLayer && scaleConfig.scale === '1210011' ? 10 : scaleConfig.maxZoom;
            
            // 创建矢量瓦片图层
            const scaleLayer = new ol.layer.VectorTile({
                source: vectorTileSource,
                style: createLayerStyle(layerConfig.id, activeConfig, scaleConfig.scale),
                visible: isVisible,
                minZoom: layerMinZoom,
                maxZoom: layerMaxZoom,
                zIndex: zIndex,
                renderMode: 'vector',
                renderBuffer: 200, // 增加渲染缓冲区，减少边缘白块
                updateWhileAnimating: true,
                updateWhileInteracting: true,
                preload: isBoundaryLayer ? 3 : 0, // 边界图层启用预加载
                // 启用文字防遮挡功能：当文字标签重叠时，只显示优先级高的，隐藏其他的
                // 这确保了在同一层级中，文字始终清晰可读，不会相互遮挡
                // 🔆 特例：灯标图层禁用declutter，允许同一位置显示多个灯标（因为灯标是三层合成图标）
                declutter: !isLightsLayer
            });
            
            // 设置图层的id属性，方便后续识别
            scaleLayer.set('id', scaleLayerId);
            scaleLayer.set('layerName', layerConfig.name || layerConfig.id);
            
            // 针对 tsslpt_merged：在瓦片加载完成时提取并生成箭头（预计算与缓存）
            if (ARROW_SYSTEM_ENABLED && layerConfig.id === 'tsslpt_merged') {
                const currentScale = scaleConfig.scale; // 捕获当前比例尺
                vectorTileSource.on('tileloadend', function(evt) {
                    try {
                        const feats = evt && evt.tile && evt.tile.getFeatures ? evt.tile.getFeatures() : null;
                        if (!feats || !feats.length) return;
                        for (let j = 0; j < feats.length; j++) {
                            upsertArrowFromPolygonFeature('tsslpt_merged', feats[j], currentScale);
                        }
                    } catch (e) {
                        console.warn('箭头生成监听器错误:', e);
                    }
                });
            }
            
            // 自动检测：如果该图层配置了符号，则在瓦片加载时生成符号
            if (SYMBOL_SYSTEM_ENABLED) {
                const symbolCfg = SYMBOL_SOURCE_LAYERS.find(c => c.srcLayerId === layerConfig.id);
                if (symbolCfg) {
                    const currentScale = scaleConfig.scale; // 捕获当前比例尺
                    vectorTileSource.on('tileloadend', function(evt) {
                        try {
                            const feats = evt && evt.tile && evt.tile.getFeatures ? evt.tile.getFeatures() : null;
                            if (!feats || !feats.length) return;
                            for (let j = 0; j < feats.length; j++) {
                                upsertSymbolFromPolygonFeature(layerConfig.id, feats[j], currentScale);
                            }
                        } catch (e) {
                            console.warn('符号生成监听器错误:', e);
                        }
                    });
                }
            }
            
            // 自动检测：如果该图层配置了网格填充，则在瓦片加载时生成网格符号
            if (GRID_FILL_SYSTEM_ENABLED) {
                const gridFillCfg = GRID_FILL_SOURCE_LAYERS.find(c => c.srcLayerId === layerConfig.id);
                if (gridFillCfg) {
                    const currentScale = scaleConfig.scale; // 捕获当前比例尺
                    vectorTileSource.on('tileloadend', function(evt) {
                        try {
                            const feats = evt && evt.tile && evt.tile.getFeatures ? evt.tile.getFeatures() : null;
                            if (!feats || !feats.length) return;
                            batchGenerateGridFill(layerConfig.id, feats, currentScale);
                        } catch (e) {
                            console.warn('[GridFill] 网格填充生成监听器错误:', e);
                        }
                    });
                }
            }
            
            // 自动检测：如果该图层配置了点图标替换，则在瓦片加载时生成图标
            if (POINT_ICON_REPLACEMENT_ENABLED) {
                const baseLayerId = layerConfig.id; // 不带比例尺后缀
                const pointIconCfg = POINT_ICON_REPLACEMENT_CONFIG.find(c => c.srcLayerId === baseLayerId);
                if (pointIconCfg) {
                    const currentScale = scaleConfig.scale; // 捕获当前比例尺
                    vectorTileSource.on('tileloadend', function(evt) {
                        try {
                            const feats = evt && evt.tile && evt.tile.getFeatures ? evt.tile.getFeatures() : null;
                            if (!feats || !feats.length) {
                                return;
                            }
                            // 批量生成点图标
                            batchGeneratePointIcons(layerConfig.id, feats, currentScale);
                        } catch (e) {
                            console.warn('[PointIconReplacement] 点图标生成监听器错误:', e);
                        }
                    });
                }
            }
            
            // 自动检测：如果该图层配置了 T 型标记，则在瓦片加载时收集片段（延迟生成）
            if (RESTRICT_TICKS_SYSTEM_ENABLED) {
                const restrictTicksCfg = RESTRICT_TICKS_SOURCE_LAYERS.find(c => c.srcLayerId === layerConfig.id);
                if (restrictTicksCfg) {
                    const currentScale = scaleConfig.scale; // 捕获当前比例尺
                    vectorTileSource.on('tileloadend', function(evt) {
                        try {
                            const feats = evt && evt.tile && evt.tile.getFeatures ? evt.tile.getFeatures() : null;
                            if (!feats || !feats.length) return;
                            // 先收集片段，等待渲染完成后再统一生成
                            collectRestrictTicksFeatures(layerConfig.id, feats, currentScale);
                        } catch (e) {
                            console.warn('[RestrictTicks] T型标记收集监听器错误:', e);
                        }
                    });
                }
            }
            
            // 🎯 陆地掩膜收集：收集 LNDARE 和 COALNE 图层数据
            if (layerConfig.id === 'lndare_merged' || layerConfig.id === 'coalne_merged') {
                const currentLayerId = layerConfig.id; // 捕获图层ID
                // 调试：确认监听器已挂载                
                vectorTileSource.on('tileloadend', function(evt) {
                    try {
                        const feats = evt && evt.tile && evt.tile.getFeatures ? evt.tile.getFeatures() : null;
                        if (!feats || !feats.length) return;                       
                        // 传入图层ID，直接添加所有要素（不检查属性）
                        LandMask.collectFromTile(feats, currentLayerId);
                    } catch (e) {
                        console.warn('[LandMask] 陆地掩膜收集监听器错误:', e);
                    }
                });
            }
                
                // 存储每个比例尺的图层（用于调试和控制）
                allLayers[`${layerConfig.id}_${scaleConfig.scale}`] = scaleLayer;
                // 添加到图层数组
                layers.push(scaleLayer);
            });
            
            // 保留原始图层引用
            // 对于边界图层(如海岸线、行政边界等)，使用1210011或8000比例尺的图层以确保清晰度
            // 对于其他图层，使用1210011或45000比例尺作为默认引用
            const isBoundaryLayer = ['coalne_merged', 'admare_merged', 'ctsare_merged'].includes(layerConfig.id);
            layer = isBoundaryLayer ? 
                allLayers[`${layerConfig.id}_1210011`] || allLayers[`${layerConfig.id}_8000`] || allLayers[`${layerConfig.id}_45000`] : 
                allLayers[`${layerConfig.id}_1210011`] || allLayers[`${layerConfig.id}_45000`];
        }

        // 存储图层对象
        allLayers[layerConfig.id] = layer;

        // 注意：对于多比例尺图层，已经在scales.forEach中添加到layers数组了
        // 对于船舶轨迹图层，需要单独添加
        if (layerConfig.id === 'vessel_trajectory') {
            layers.push(layer);
        }
    });
    // 创建地图对象
    map = new ol.Map({
        target: id,
        layers: layers,
        view: new ol.View({
            // 初始中心点设置为与用户TileServer GL数据匹配的位置
            // 将经纬度坐标转换为 EPSG:3857 Web Mercator 投影
            center: ol.proj.fromLonLat([121.89331, 38.98503]),
            zoom: 7,  // 初始缩放级别
            maxZoom: 14, // 最大zoom级别，限制最大放大到14
            minZoom: 0,  // 最小zoom级别
            projection: 'EPSG:3857', // 明确指定使用 Web Mercator 投影
            // 关键：启用整数缩放步进约束，滚轮微动也会跳至相邻整数级
            constrainResolution: true,
            // 保留平滑动画体验（与我们自定义动画协同工作）
            smoothResolutionConstraint: true
        })
    });

    // 早期挂载 ArrowLayer（在业务加载前），确保后续只在点图层渲染箭头
    if (ARROW_SYSTEM_ENABLED) {
        const arrowLayer = createOrGetArrowLayer();
        map.addLayer(arrowLayer);
        allLayers[ARROW_LAYER_ID] = arrowLayer;
    }
    
    // 挂载 GridFillLayer（区域网格符号填充层）- zIndex: 59000
    if (GRID_FILL_SYSTEM_ENABLED) {
        const gridFillLayer = createOrGetGridFillLayer();
        map.addLayer(gridFillLayer);
        allLayers[GRID_FILL_LAYER_ID] = gridFillLayer;
    }
    
     // 挂载 RestrictTicksLayer（限制区 T 型边界标记层）- zIndex: -100（确保在所有比例尺的陆地图层之下）
     if (RESTRICT_TICKS_SYSTEM_ENABLED) {
         const restrictTicksLayer = createOrGetRestrictTicksLayer();
         map.addLayer(restrictTicksLayer);
         allLayers[RESTRICT_TICKS_LAYER_ID] = restrictTicksLayer;
     }
    
    // 挂载 RestrictBoundaryIconLayer（限制区边界图标层）- zIndex: 100001（在 T 标记之上）
    if (RESTRICT_BOUNDARY_ICON_ENABLED) {
        const restrictBoundaryIconLayer = createOrGetRestrictBoundaryIconLayer();
        map.addLayer(restrictBoundaryIconLayer);
        allLayers[RESTRICT_BOUNDARY_ICON_LAYER_ID] = restrictBoundaryIconLayer;
    }
    
    // 挂载 PointIconReplacementLayer（点图标替换层）- zIndex: 70000
    if (POINT_ICON_REPLACEMENT_ENABLED) {
        const pointIconReplacementLayer = createOrGetPointIconReplacementLayer();
        map.addLayer(pointIconReplacementLayer);
        allLayers[POINT_ICON_REPLACEMENT_LAYER_ID] = pointIconReplacementLayer;
    }
    
    // 挂载 SymbolLayer（区域中心图标层）- zIndex: 60000
    if (SYMBOL_SYSTEM_ENABLED) {
        const symbolLayer = createOrGetSymbolLayer();
        map.addLayer(symbolLayer);
        allLayers[SYMBOL_LAYER_ID] = symbolLayer;
    }

    // 添加自定义鼠标位置显示 - 小数格式
    const mousePositionElement = document.getElementById('mouse-position');
    const scaleBarElement = document.getElementById('scale-bar');
    
    // 定义zoom级别和比例尺的对应关系
    const zoomScaleMap = {
        14: '0.4nm',
        13: '0.9nm',
        12: '1nm',
        11: '3nm',
        10: '5nm',
        9: '10nm',
        8: '30nm',
        7: '50nm',
        6: '100nm',
        5: '200nm',
        4: '300nm',
        3: '500nm'
    };
    
    // 更新比例尺显示的函数
    function updateScaleBar() {
        if (scaleBarElement) {
            const zoom = Math.round(map.getView().getZoom());
            const scale = zoomScaleMap[zoom] || '--';
            scaleBarElement.textContent = `比例尺: ${scale}`;
        }
    }
    
    if (mousePositionElement) {
        map.on('pointermove', function(evt) {
            const coordinate = ol.proj.toLonLat(evt.coordinate);
            const lon = coordinate[0];
            const lat = coordinate[1];
            
            // 格式化为小数格式（保留6位小数）
            const lonFormatted = lon.toFixed(6);
            const latFormatted = lat.toFixed(6);
            
            // 显示格式：经度, 纬度
            mousePositionElement.innerHTML = `坐标: ${lonFormatted}, ${latFormatted}<span id="scale-bar" style="margin-left: 15px; padding-left: 15px; border-left: 1px solid #ccc;">比例尺: ${zoomScaleMap[Math.round(map.getView().getZoom())] || '--'}</span>`;
        });
    }
    
    // 监听zoom级别变化，实时更新比例尺
    map.getView().on('change:resolution', function() {
        updateScaleBar();
    });
    
    // 初始化时更新一次比例尺
    updateScaleBar();
    
    // （移除）调试面板
    
    // 添加zoom级别和比例尺显示
    map.getView().on('change:resolution', function() {
        // 开关控制：缩放整数跳变（带动画）
        if (ENABLE_INTEGER_ZOOM_JUMP) {
            const view = map.getView();
            const currentExact = view.getZoom();
            if (lastSnappedZoomInt === null || !Number.isFinite(lastSnappedZoomInt)) {
                lastSnappedZoomInt = Math.round(currentExact);
            }

            if (!zoomSnapLock) {
                const diff = currentExact - lastSnappedZoomInt;
                if (Math.abs(diff) > 0.001) {
                    // 放大：向上取整；缩小：向下取整
                    let targetZoom = diff > 0 ? Math.ceil(currentExact) : Math.floor(currentExact);
                    const maxZ = view.getMaxZoom();
                    const minZ = view.getMinZoom();
                    if (targetZoom > maxZ) targetZoom = maxZ;
                    if (targetZoom < minZ) targetZoom = minZ;

                    if (Math.abs(targetZoom - currentExact) > 0.001) {
                        const center = view.getCenter(); // 锁定中心
                        zoomSnapLock = true;
                        view.animate(
                            { center: center, zoom: targetZoom, duration: ZOOM_JUMP_ANIMATION_MS, easing: (ol.easing && ol.easing.easeOut) ? ol.easing.easeOut : undefined },
                            function() {
                                lastSnappedZoomInt = targetZoom;
                                zoomSnapLock = false;
                            }
                        );
                        return; // 动画期间中断后续统计与日志，避免抖动
                    } else {
                        lastSnappedZoomInt = targetZoom;
                    }
                }
            }
        }
        const zoom = Math.round(map.getView().getZoom());
        const exactZoom = map.getView().getZoom();
        let scaleText = '';
        let expectedScale = '';
        
        // 根据新的重叠设计显示比例尺信息
        if (zoom === 8) {
            scaleText = '比例尺: 1:120000';
            expectedScale = '120000';
        } else if (zoom === 9) {
            scaleText = '比例尺: 1:120000 + 1:50000';
            expectedScale = '50000,120000';
        } else if (zoom === 10) {
            scaleText = '比例尺: 1:120000 + 1:50000 + 1:30000';
            expectedScale = '30000,50000,120000';
        } else if (zoom === 11) {
            scaleText = '比例尺: 1:1210011 + 1:15000 + 1:30000 + 1:50000 + 1:120000';
            expectedScale = '1210011,15000,30000,50000,120000';
        } else if (zoom === 12) {
            scaleText = '比例尺: 1:1210011 + 1:15000 + 1:30000 + 1:50000';
            expectedScale = '1210011,15000,30000,50000';
        } else if (zoom === 13) {
            scaleText = '比例尺: 1:1210011 + 1:15000 + 1:30000';
            expectedScale = '1210011,15000,30000';
        } else if (zoom === 14) {
            scaleText = '比例尺: 1:1210011 + 1:15000';
            expectedScale = '1210011,15000';
        }
                
        // 检查哪些图层当前可见
        let visibleLayers = [];
        let activeScales = new Set();
        let debugInfo = [];
        
        Object.keys(allLayers).forEach(layerId => {
            const layer = allLayers[layerId];
            if (layer && layer.getVisible && layer.getVisible()) {
                const minZ = layer.getMinZoom ? layer.getMinZoom() : 'none';
                const maxZ = layer.getMaxZoom ? layer.getMaxZoom() : 'none';
                
                // 记录前几个可见图层的详细信息用于调试
                if (debugInfo.length < 5) {
                    debugInfo.push(`${layerId}: min=${minZ}, max=${maxZ}, visible=true`);
                }
                
                // 检查这个图层是否在当前zoom范围内应该显示
                if (minZ !== 'none' && maxZ !== 'none') {
                    if (zoom >= minZ && zoom <= maxZ) {
                        visibleLayers.push(`${layerId}(${minZ}-${maxZ})`);
                        
                        // 提取比例尺信息
                        const match = layerId.match(/(\d+)_/);
                        if (match) {
                            activeScales.add(match[1]);
                        }
                    }
                }
            }
        });
        // 更新页面上的显示（如果有zoom-info元素）
        const zoomInfo = document.getElementById('zoom-info');
        if (zoomInfo) {
            zoomInfo.textContent = `Zoom: ${zoom} - ${scaleText}`;
        }
        
        // 缩放变化时刷新点图层，重新计算覆盖关系
        // 延迟200ms，确保瓦片已加载并且缩放动画完成
        setTimeout(() => refreshAllPointLayers(), 200);
    });
    
    // 触发一次显示
    map.getView().dispatchEvent('change:resolution');
    
    // 初始化船舶轨迹图层样式
    initializeVesselTrajectoryLayer();
    
    // 在标题右侧添加快速定位下拉框
    (function addQuickLocateDropdown() {
        // 找到header中的h1标题
        const headerContent = document.querySelector('.header-content');
        const h1Element = headerContent ? headerContent.querySelector('h1') : null;
        if (!h1Element) return;
        
        let locateBar = document.getElementById('quick-locate-bar');
        if (!locateBar) {
            locateBar = document.createElement('div');
            locateBar.id = 'quick-locate-bar';
            // 使用相对定位，紧挨着标题
            locateBar.style.display = 'inline-flex';
            locateBar.style.gap = '3px';             // 缩小间距
            locateBar.style.alignItems = 'center';
            locateBar.style.marginLeft = '15px';
            locateBar.style.background = 'rgba(255,255,255,0.95)';
            locateBar.style.border = '1px solid #ddd';
            locateBar.style.borderRadius = '4px';
            locateBar.style.padding = '3px 6px';     // 缩小内边距
            locateBar.style.fontSize = '11px';
            
            const label = document.createElement('span');
            label.textContent = '定位:';  // 缩短文字
            label.style.color = '#555';
            label.style.fontSize = '11px';
            label.style.whiteSpace = 'nowrap';
            
            const select = document.createElement('select');
            select.id = 'quick-locate-select';
            select.style.padding = '2px 4px';  // 减小内边距
            select.style.fontSize = '11px';
            select.style.minWidth = '90px';    // 从140px缩短到90px (缩短约三分之一)
            select.style.maxWidth = '110px';   // 限制最大宽度
            select.style.border = '1px solid #ccc';
            select.style.borderRadius = '3px';
            
            const places = [
                { name: '大连', lon: 121.6283, lat: 38.9182 },
                { name: '青岛', lon: 120.4085, lat: 36.0759 },
                { name: '威海', lon: 122.12, lat: 37.50 },
                { name: '天津', lon: 117.70, lat: 38.95 },
                { name: '黄骅', lon: 117.83, lat: 38.30 },
                { name: '秦皇岛', lon: 119.60, lat: 39.93 }
            ];
            
            const defaultOption = document.createElement('option');
            defaultOption.value = '';
            defaultOption.textContent = '选择港口';
            select.appendChild(defaultOption);
            
            places.forEach(p => {
                const opt = document.createElement('option');
                opt.value = `${p.lon},${p.lat}`;
                opt.textContent = p.name;
                select.appendChild(opt);
            });
            
            select.addEventListener('change', () => {
                const val = select.value;
                if (!val) return;
                const [lonStr, latStr] = val.split(',');
                const lon = parseFloat(lonStr);
                const lat = parseFloat(latStr);
                if (!isNaN(lon) && !isNaN(lat)) {
                    const view = map.getView();
                    const coord = ol.proj.fromLonLat([lon, lat]);
                    view.setCenter(coord);
                    // 设置缩放级别为10
                    const maxZoom = view.getMaxZoom();
                    view.setZoom(Math.min(10, maxZoom));
                }
                select.value = '';
            });
            
            locateBar.appendChild(label);
            locateBar.appendChild(select);
            // 将快速定位添加到标题后面
            h1Element.appendChild(locateBar);
        }
    })();
    
    // 在定位按钮右侧添加图层控制统一按钮
    (function addLayerControlDropdown() {
        const headerContent = document.querySelector('.header-content');
        const h1Element = headerContent ? headerContent.querySelector('h1') : null;
        if (!h1Element) return;
        
        let layerDropdown = document.getElementById('layer-dropdown-container');
        if (!layerDropdown) {
            // 创建下拉容器
            layerDropdown = document.createElement('div');
            layerDropdown.id = 'layer-dropdown-container';
            layerDropdown.style.display = 'inline-flex';
            layerDropdown.style.position = 'relative';
            layerDropdown.style.marginLeft = '8px';
            
            // 创建按钮
            const layerBtn = document.createElement('button');
            layerBtn.id = 'layer-dropdown-btn';
            layerBtn.innerHTML = '🗂️ 图层';
            layerBtn.style.padding = '3px 10px';
            layerBtn.style.fontSize = '11px';
            layerBtn.style.background = 'rgba(255,255,255,0.95)';
            layerBtn.style.border = '1px solid #ddd';
            layerBtn.style.borderRadius = '4px';
            layerBtn.style.cursor = 'pointer';
            layerBtn.style.color = '#555';
            layerBtn.style.whiteSpace = 'nowrap';
            layerBtn.style.transition = 'all 0.2s';
            
            layerBtn.addEventListener('mouseenter', function() {
                this.style.background = '#f0f0f0';
            });
            layerBtn.addEventListener('mouseleave', function() {
                this.style.background = 'rgba(255,255,255,0.95)';
            });
            
            // 创建下拉菜单
            const dropdownMenu = document.createElement('div');
            dropdownMenu.id = 'layer-dropdown-menu';
            dropdownMenu.style.position = 'absolute';
            dropdownMenu.style.top = '100%';
            dropdownMenu.style.left = '0';
            dropdownMenu.style.marginTop = '4px';
            dropdownMenu.style.background = 'white';
            dropdownMenu.style.border = '1px solid #ddd';
            dropdownMenu.style.borderRadius = '4px';
            dropdownMenu.style.boxShadow = '0 2px 8px rgba(0,0,0,0.15)';
            dropdownMenu.style.minWidth = '140px';
            dropdownMenu.style.zIndex = '2000';
            dropdownMenu.style.display = 'none';
            
            // 创建三个选项
            const options = [
                { text: '📊 图层控制', id: 'layer-control-panel', type: 'right' },
                { text: '📋 其他层级', id: 'extra-layer-panel', type: 'left' },
                { text: '⭐ 特殊图层', id: 'special-layer-panel', type: 'left' }
            ];
            
            options.forEach((option, index) => {
                const item = document.createElement('div');
                item.style.padding = '8px 12px';
                item.style.fontSize = '11px';
                item.style.cursor = 'pointer';
                item.style.transition = 'background 0.2s';
                item.style.color = '#333';
                item.style.whiteSpace = 'nowrap';
                if (index > 0) {
                    item.style.borderTop = '1px solid #f0f0f0';
                }
                
                item.textContent = option.text;
                
                item.addEventListener('mouseenter', function() {
                    this.style.background = '#f5f5f5';
                });
                item.addEventListener('mouseleave', function() {
                    this.style.background = 'white';
                });
                
                item.addEventListener('click', function() {
                    // 关闭下拉菜单
                    dropdownMenu.style.display = 'none';
                    
                    // 显示对应的面板
                    if (option.type === 'right') {
                        // 图层控制面板（右侧）
                        const panel = document.getElementById(option.id);
                        if (panel) {
                            const isVisible = panel.style.display !== 'none';
                            panel.style.display = isVisible ? 'none' : 'block';
                        }
                    } else {
                        // 其他层级或特殊图层（左侧）
                        const panel = document.getElementById(option.id);
                        if (panel) {
                            const isVisible = panel.style.display !== 'none';
                            if (!isVisible) {
                                // 打开面板时刷新列表
                                if (option.id === 'extra-layer-panel' && window.buildExtraLayerList) {
                                    window.buildExtraLayerList();
                                }
                                panel.style.display = 'block';
                            } else {
                                panel.style.display = 'none';
                            }
                        }
                    }
                });
                
                dropdownMenu.appendChild(item);
            });
            
            // 点击按钮切换下拉菜单
            layerBtn.addEventListener('click', function(e) {
                e.stopPropagation();
                const isVisible = dropdownMenu.style.display !== 'none';
                dropdownMenu.style.display = isVisible ? 'none' : 'block';
            });
            
            // 点击页面其他地方关闭下拉菜单
            document.addEventListener('click', function(e) {
                if (!layerDropdown.contains(e.target)) {
                    dropdownMenu.style.display = 'none';
                }
            });
            
            layerDropdown.appendChild(layerBtn);
            layerDropdown.appendChild(dropdownMenu);
            h1Element.appendChild(layerDropdown);
        }
    })();
    
    // 初始化信息弹窗
    initInfoPopup();
    
    // 初始化"其他层级图层"控制面板（左侧独立）
    createExtraScaleLayerPanel();
    
    // 初始化"特殊图层"控制面板（箭头等特殊渲染图层）
    createSpecialLayerPanel();
    
    // 检查非底图图层的初始可见性，自动隐藏底图等深线（避免冲突）
    setTimeout(() => {
        const nonBaseScales = ['8000', '12000', '15000', '22000', '45000'];
        let hasVisibleNonBaseLayer = false;
        
        // 检查是否有任何非底图图层可见
        Object.keys(allLayers).forEach(key => {
            const layer = allLayers[key];
            if (layer && layer.getVisible && layer.getVisible()) {
                // 检查该图层是否属于非底图比例尺
                for (const scale of nonBaseScales) {
                    if (key.includes(`_${scale}`)) {
                        hasVisibleNonBaseLayer = true;
                        break;
                    }
                }
            }
        });
        
        // 如果有非底图图层可见，自动隐藏底图等深线
        if (hasVisibleNonBaseLayer) {
            const baseDepcntLayer = allLayers['depcnt_merged_1210011'];
            if (baseDepcntLayer && baseDepcntLayer.setVisible) {
                baseDepcntLayer.setVisible(false);
            }
            // 同步更新右侧面板勾选状态
            const depcntCheckbox = document.getElementById('layer-depcnt_merged');
            if (depcntCheckbox) {
                depcntCheckbox.checked = false;
            }
        }
    }, 100); // 延迟100ms确保所有图层初始化完成
    
    // 创建中心点图标图层（在所有面图层加载后）
    setTimeout(() => {
        createCenterIconLayers(map, allLayers, layerConfigurations, layerConfigurations2);
    }, 1500);
    
    return map;
}

/**
 * 创建图层控制面板
 */
function createLayerControlPanel() {
    // 检查是否已存在图层控制面板
    let controlPanel = document.getElementById('layer-control-panel');
    
    if (!controlPanel) {
        // 创建图层控制面板元素
        controlPanel = document.createElement('div');
        controlPanel.id = 'layer-control-panel';
        controlPanel.className = 'layer-control-panel';
        controlPanel.style.display = 'none';  // 默认关闭面板
        
        // 添加标题和关闭按钮
        const header = document.createElement('div');
        header.style.display = 'flex';
        header.style.alignItems = 'center';
        header.style.justifyContent = 'space-between';

        const title = document.createElement('h3');
        title.textContent = '图层控制';
        title.style.margin = '0';

        const collapseBtn = document.createElement('button');
        collapseBtn.textContent = '关闭';
        collapseBtn.style.marginLeft = '10px';
        collapseBtn.style.padding = '4px 8px';
        collapseBtn.style.fontSize = '12px';

        header.appendChild(title);
        header.appendChild(collapseBtn);
        controlPanel.appendChild(header);
        
        // 创建图层控制项容器
        const controlsContainer = document.createElement('div');
        controlsContainer.className = 'layer-controls';
        
        // 为每个图层创建控制项
        layerConfigurations.forEach(config => {
            // 如果是LNDARE图层且SHOW_LNDARE为false，则跳过创建控制项
            if (config.id === 'lndare_merged' && !SHOW_LNDARE) {
                return;
            }
            
            const controlItem = document.createElement('div');
            controlItem.className = 'layer-control-item';
            
            // 创建复选框
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.id = `layer-${config.id}`;
            
            // 仅以 1210011 版本和主图层为依据，避免影响其它层级面板
            let isVisible = false;
            const baseScaleLayer = allLayers[`${config.id}_1210011`];
            if (baseScaleLayer && baseScaleLayer.getVisible && baseScaleLayer.getVisible()) {
                isVisible = true;
            }
            const mainLayerRef = allLayers[config.id];
            if (mainLayerRef && mainLayerRef.getVisible && mainLayerRef.getVisible()) {
                isVisible = true;
            }
            checkbox.checked = isVisible;
            
            // 创建标签
            const label = document.createElement('label');
            label.htmlFor = `layer-${config.id}`;
            
            // 创建颜色指示器
            const colorIndicator = document.createElement('span');
            colorIndicator.className = 'color-indicator';
            colorIndicator.style.backgroundColor = config.color;
            
            // 创建图层名称文本
            const layerName = document.createTextNode(config.name);
            
            // 组合标签内容
            label.appendChild(colorIndicator);
            label.appendChild(layerName);
            
            // 添加图层信息显示
            const layerInfo = document.createElement('span');
            layerInfo.className = 'layer-info';
            layerInfo.id = `layer-info-${config.id}`;
            layerInfo.textContent = '0 要素';
            
            // 组合控制项
            controlItem.appendChild(checkbox);
            controlItem.appendChild(label);
            controlItem.appendChild(layerInfo);
            
            // 添加到容器
            controlsContainer.appendChild(controlItem);
            
            // 添加事件监听器 - 仅控制 1210011 与主图层引用
            checkbox.addEventListener('change', function() {
                const isChecked = this.checked;
                // 控制 1210011 版本
                const baseLayer = allLayers[`${config.id}_1210011`];
                if (baseLayer && baseLayer.setVisible) {
                    baseLayer.setVisible(isChecked);
                }
                // 控制主图层引用（如果存在）
                const mainLayer = allLayers[config.id];
                if (mainLayer && mainLayer.setVisible) {
                    mainLayer.setVisible(isChecked);
                }
                
                // 刷新所有点图层，重新计算覆盖关系
                // 延迟100ms确保图层可见性已更新
                setTimeout(() => refreshAllPointLayers(), 100);
            });
        });
        
        // 添加到控制面板
        controlPanel.appendChild(controlsContainer);
        
        // 添加额外的控制按钮
        const controlButtons = document.createElement('div');
        controlButtons.style.marginTop = '15px';
        controlButtons.style.display = 'flex';
        controlButtons.style.gap = '8px';
        controlButtons.style.flexWrap = 'wrap';
        
        // 显示全部按钮
        const showAllBtn = document.createElement('button');
        showAllBtn.textContent = '显示全部';
        showAllBtn.style.padding = '6px 10px';
        showAllBtn.style.fontSize = '12px';
        showAllBtn.addEventListener('click', function() {
            layerConfigurations.forEach(config => {
                // 如果是LNDARE图层且SHOW_LNDARE为false，则跳过
                if (config.id === 'lndare_merged' && !SHOW_LNDARE) {
                    return;
                }
                
                const checkbox = document.getElementById(`layer-${config.id}`);
                if (checkbox) {
                    checkbox.checked = true;
                }
                
                // 显示所有比例尺版本
                ['1210011', '15000', '30000', '50000', '120000'].forEach(scale => {
                    const scaleLayerId = `${config.id}_${scale}`;
                    const layer = allLayers[scaleLayerId];
                    if (layer && layer.setVisible) {
                        layer.setVisible(true);
                    }
                });
                
                // 也显示主图层
                const mainLayer = allLayers[config.id];
                if (mainLayer && mainLayer.setVisible) {
                    mainLayer.setVisible(true);
                }
            });
        });
        controlButtons.appendChild(showAllBtn);
        
        // 隐藏全部按钮
        const hideAllBtn = document.createElement('button');
        hideAllBtn.textContent = '隐藏全部';
        hideAllBtn.style.padding = '6px 10px';
        hideAllBtn.style.fontSize = '12px';
        hideAllBtn.addEventListener('click', function() {
            layerConfigurations.forEach(config => {
                // 如果是LNDARE图层且SHOW_LNDARE为false，则跳过
                if (config.id === 'lndare_merged' && !SHOW_LNDARE) {
                    return;
                }
                
                const checkbox = document.getElementById(`layer-${config.id}`);
                if (checkbox) {
                    checkbox.checked = false;
                }
                
                // 隐藏所有比例尺版本
                ['1210011', '15000', '30000', '50000', '120000'].forEach(scale => {
                    const scaleLayerId = `${config.id}_${scale}`;
                    const layer = allLayers[scaleLayerId];
                    if (layer && layer.setVisible) {
                        layer.setVisible(false);
                    }
                });
                
                // 也隐藏主图层
                const mainLayer = allLayers[config.id];
                if (mainLayer && mainLayer.setVisible) {
                    mainLayer.setVisible(false);
                }
            });
        });
        controlButtons.appendChild(hideAllBtn);
        
        // 添加到控制面板
        controlPanel.appendChild(controlButtons);

        // 关闭按钮交互
        collapseBtn.addEventListener('click', function() {
            controlPanel.style.display = 'none';
        });
        
        // 添加到地图容器
        const mapContainer = document.getElementById('map-container');
        if (mapContainer) {
            mapContainer.appendChild(controlPanel);
        }
    }
}

/**
 * 创建“其他层级图层”控制面板（独立于右侧图层控制）
 */
function createExtraScaleLayerPanel() {
    const mapContainer = document.getElementById('map-container');
    if (!mapContainer) return;

    // 创建切换按钮（已移到标题栏，这里不再显示）
    let toggleBtn = document.getElementById('extra-layer-toggle');
    if (!toggleBtn) {
        toggleBtn = document.createElement('button');
        toggleBtn.id = 'extra-layer-toggle';
        toggleBtn.textContent = '其他层级';
        toggleBtn.style.position = 'absolute';
        toggleBtn.style.left = '10px';
        toggleBtn.style.top = '60px';
        toggleBtn.style.zIndex = '1500';
        toggleBtn.style.padding = '6px 10px';
        toggleBtn.style.fontSize = '12px';
        toggleBtn.style.display = 'none';  // 隐藏，统一使用标题栏按钮
        mapContainer.appendChild(toggleBtn);
    }

    // 创建面板
    let panel = document.getElementById('extra-layer-panel');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'extra-layer-panel';
        panel.style.position = 'absolute';
        panel.style.left = '10px';
        panel.style.top = '100px';
        panel.style.zIndex = '1500';
        panel.style.background = 'rgba(255,255,255,0.95)';
        panel.style.border = '1px solid #ccc';
        panel.style.borderRadius = '4px';
        panel.style.padding = '8px';
        panel.style.fontSize = '12px';
        panel.style.width = '280px';
        panel.style.maxHeight = '50%';
        panel.style.overflow = 'auto';
        panel.style.display = 'none';

        const header = document.createElement('div');
        header.style.display = 'flex';
        header.style.alignItems = 'center';
        header.style.justifyContent = 'space-between';

        // 左侧：总开关 + 标题
        const leftSection = document.createElement('div');
        leftSection.style.display = 'flex';
        leftSection.style.alignItems = 'center';
        leftSection.style.gap = '8px';

        // 总开关复选框
        const masterCheckbox = document.createElement('input');
        masterCheckbox.type = 'checkbox';
        masterCheckbox.id = 'extra-layer-master-toggle';
        masterCheckbox.checked = false;  // 默认关闭
        masterCheckbox.style.cursor = 'pointer';
        masterCheckbox.style.width = '16px';
        masterCheckbox.style.height = '16px';

        const title = document.createElement('div');
        title.textContent = '其他层级图层';
        title.style.fontWeight = 'bold';

        leftSection.appendChild(masterCheckbox);
        leftSection.appendChild(title);

        const closeBtn = document.createElement('button');
        closeBtn.textContent = '关闭';
        closeBtn.style.padding = '4px 8px';
        closeBtn.style.fontSize = '12px';
        closeBtn.addEventListener('click', function() {
            panel.style.display = 'none';
        });

        header.appendChild(leftSection);
        header.appendChild(closeBtn);
        panel.appendChild(header);

        const desc = document.createElement('div');
        desc.textContent = '控制 8000/12000/15000/22000/45000 层级，不影响右侧面板';
        desc.style.color = '#555';
        desc.style.margin = '6px 0';
        panel.appendChild(desc);

        const list = document.createElement('div');
        list.id = 'extra-layer-list';
        panel.appendChild(list);
        
        // 创建初始化列表的函数
        function buildExtraLayerList() {
            list.innerHTML = '';
            const targetScales = ['8000','12000','15000','22000','45000'];
            layerConfigurations2.forEach(config => {
                // 跳过非矢量数据图层配置（如城市/岛屿/轨迹）
                if (!config || !config.id) return;
                if (['vessel_trajectory', 'cities_layer', 'islands_layer'].includes(config.id)) return;

                targetScales.forEach(scaleStr => {
                    const scaleLayerId = `${config.id}_${scaleStr}`;
                    const layer = allLayers[scaleLayerId];
                    // 仅显示已创建的比例尺图层项
                    if (!layer) return;  // 只显示存在的图层
                    
                    const row = document.createElement('div');
                    row.style.display = 'flex';
                    row.style.alignItems = 'center';
                    row.style.gap = '6px';
                    row.style.margin = '4px 0';

                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.checked = layer.getVisible ? layer.getVisible() : false;
                    cb.addEventListener('change', function() {
                        if (layer && layer.setVisible) {
                            layer.setVisible(cb.checked);
                            
                            // 检查是否所有复选框都勾选了
                            const allCheckboxes = list.querySelectorAll('input[type="checkbox"]');
                            const allChecked = Array.from(allCheckboxes).every(checkbox => checkbox.checked);
                            const anyChecked = Array.from(allCheckboxes).some(checkbox => checkbox.checked);
                            
                            // 更新总开关状态
                            const masterCb = document.getElementById('extra-layer-master-toggle');
                            if (masterCb) {
                                masterCb.checked = allChecked && anyChecked;
                            }
                            
                            // 刷新所有点图层，重新计算覆盖关系
                            setTimeout(() => refreshAllPointLayers(), 100);
                        }
                    });

                    const label = document.createElement('label');
                    label.textContent = `${config.name} [${scaleStr}]`;
                    label.style.cursor = 'pointer';
                    label.style.userSelect = 'none';
                    label.addEventListener('click', function() {
                        cb.checked = !cb.checked;
                        cb.dispatchEvent(new Event('change'));
                    });

                    // 颜色指示
                    const dot = document.createElement('span');
                    dot.style.display = 'inline-block';
                    dot.style.width = '10px';
                    dot.style.height = '10px';
                    dot.style.borderRadius = '50%';
                    dot.style.background = config.color;

                    row.appendChild(cb);
                    row.appendChild(dot);
                    row.appendChild(label);
                    list.appendChild(row);
                });
            });
        }
        
        // 立即初始化列表
        buildExtraLayerList();

        // 快捷按钮
        const ctrlBar = document.createElement('div');
        ctrlBar.style.display = 'flex';
        ctrlBar.style.gap = '8px';
        ctrlBar.style.marginTop = '8px';

        const showAllBtn = document.createElement('button');
        showAllBtn.textContent = '全部显示';
        showAllBtn.style.padding = '4px 8px';
        showAllBtn.style.fontSize = '12px';
        showAllBtn.addEventListener('click', function() {
            // 显示所有非底图图层
            ['8000','12000','15000','22000','45000'].forEach(scaleStr => {
                Object.keys(allLayers).forEach(key => {
                    if (key.endsWith(`_${scaleStr}`)) {
                        const lyr = allLayers[key];
                        if (lyr && lyr.setVisible) lyr.setVisible(true);
                    }
                });
            });
            // 勾选所有复选框
            list.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = true);
            
            // 同步更新总开关状态
            masterCheckbox.checked = true;
            
            // 自动隐藏底图的等深线图层（避免干扰非底图数据查看）
            const baseDepcntLayer = allLayers['depcnt_merged_1210011'];
            if (baseDepcntLayer && baseDepcntLayer.setVisible) {
                baseDepcntLayer.setVisible(false);
            }
            // 同时取消右侧面板中等深线的勾选状态
            const depcntCheckbox = document.getElementById('layer-depcnt_merged');
            if (depcntCheckbox) {
                depcntCheckbox.checked = false;
            }
            
            // 刷新所有点图层，重新计算覆盖关系
            setTimeout(() => refreshAllPointLayers(), 100);
        });

        const hideAllBtn = document.createElement('button');
        hideAllBtn.textContent = '全部隐藏';
        hideAllBtn.style.padding = '4px 8px';
        hideAllBtn.style.fontSize = '12px';
        hideAllBtn.addEventListener('click', function() {
            // 隐藏所有非底图图层
            ['8000','12000','15000','22000','45000'].forEach(scaleStr => {
                Object.keys(allLayers).forEach(key => {
                    if (key.endsWith(`_${scaleStr}`)) {
                        const lyr = allLayers[key];
                        if (lyr && lyr.setVisible) lyr.setVisible(false);
                    }
                });
            });
            // 取消勾选
            list.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = false);
            
            // 同步更新总开关状态
            masterCheckbox.checked = false;
            
            // 可选：恢复底图等深线显示
            // const baseDepcntLayer = allLayers['depcnt_merged_1210011'];
            // if (baseDepcntLayer && baseDepcntLayer.setVisible) {
            //     baseDepcntLayer.setVisible(true);
            //     const depcntCheckbox = document.getElementById('layer-depcnt_merged');
            //     if (depcntCheckbox) depcntCheckbox.checked = true;
            // }
            
            // 刷新所有点图层，重新计算覆盖关系
            setTimeout(() => refreshAllPointLayers(), 100);
        });

        ctrlBar.appendChild(showAllBtn);
        ctrlBar.appendChild(hideAllBtn);
        panel.appendChild(ctrlBar);

        // 总开关事件监听器
        masterCheckbox.addEventListener('change', function() {
            const isChecked = this.checked;
            
            if (isChecked) {
                // 显示所有非底图图层
                ['8000','12000','15000','22000','45000'].forEach(scaleStr => {
                    Object.keys(allLayers).forEach(key => {
                        if (key.endsWith(`_${scaleStr}`)) {
                            const lyr = allLayers[key];
                            if (lyr && lyr.setVisible) lyr.setVisible(true);
                        }
                    });
                });
                // 勾选所有复选框
                list.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = true);
                
                // 自动隐藏底图的等深线图层（避免干扰非底图数据查看）
                const baseDepcntLayer = allLayers['depcnt_merged_1210011'];
                if (baseDepcntLayer && baseDepcntLayer.setVisible) {
                    baseDepcntLayer.setVisible(false);
                }
                // 同时取消右侧面板中等深线的勾选状态
                const depcntCheckbox = document.getElementById('layer-depcnt_merged');
                if (depcntCheckbox) {
                    depcntCheckbox.checked = false;
                }
            } else {
                // 隐藏所有非底图图层
                ['8000','12000','15000','22000','45000'].forEach(scaleStr => {
                    Object.keys(allLayers).forEach(key => {
                        if (key.endsWith(`_${scaleStr}`)) {
                            const lyr = allLayers[key];
                            if (lyr && lyr.setVisible) lyr.setVisible(false);
                        }
                    });
                });
                // 取消勾选
                list.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = false);
            }
            
            // 刷新所有点图层，重新计算覆盖关系
            setTimeout(() => refreshAllPointLayers(), 100);
        });
        
        // 初始化：默认隐藏所有其他层级图层
        ['8000','12000','15000','22000','45000'].forEach(scaleStr => {
            Object.keys(allLayers).forEach(key => {
                if (key.endsWith(`_${scaleStr}`)) {
                    const lyr = allLayers[key];
                    if (lyr && lyr.setVisible) lyr.setVisible(false);
                }
            });
        });
        mapContainer.appendChild(panel);

        // 切换按钮行为（虽然按钮已隐藏，但保留事件以防需要）
        toggleBtn.addEventListener('click', function() {
            if (panel.style.display === 'none') {
                // 重新打开时重建列表，反映最新状态
                buildExtraLayerList();
                panel.style.display = 'block';
            } else {
                panel.style.display = 'none';
            }
        });
        
        // 将buildExtraLayerList函数暴露到全局，以便标题栏按钮可以调用
        window.buildExtraLayerList = buildExtraLayerList;
    }
}

/**
 * 创建"特殊图层"控制面板（用于箭头图层等特殊渲染图层）
 */
function createSpecialLayerPanel() {
    const mapContainer = document.getElementById('map-container');
    if (!mapContainer) return;

    // 创建切换按钮（已移到标题栏，这里不再显示）
    let toggleBtn = document.getElementById('special-layer-toggle');
    if (!toggleBtn) {
        toggleBtn = document.createElement('button');
        toggleBtn.id = 'special-layer-toggle';
        toggleBtn.textContent = '特殊图层';
        toggleBtn.style.position = 'absolute';
        toggleBtn.style.left = '90px';  // 放在"其他层级"按钮右侧
        toggleBtn.style.top = '60px';
        toggleBtn.style.zIndex = '1500';
        toggleBtn.style.padding = '6px 10px';
        toggleBtn.style.fontSize = '12px';
        toggleBtn.style.background = '#4a90e2';
        toggleBtn.style.color = 'white';
        toggleBtn.style.border = 'none';
        toggleBtn.style.borderRadius = '3px';
        toggleBtn.style.cursor = 'pointer';
        toggleBtn.style.display = 'none';  // 隐藏，统一使用标题栏按钮
        mapContainer.appendChild(toggleBtn);
    }

    // 创建面板
    let panel = document.getElementById('special-layer-panel');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'special-layer-panel';
        panel.style.position = 'absolute';
        panel.style.left = '90px';
        panel.style.top = '100px';
        panel.style.zIndex = '1500';
        panel.style.background = 'rgba(255,255,255,0.95)';
        panel.style.border = '1px solid #4a90e2';
        panel.style.borderRadius = '4px';
        panel.style.padding = '10px';
        panel.style.fontSize = '12px';
        panel.style.width = '250px';
        panel.style.maxHeight = '400px';
        panel.style.overflow = 'auto';
        panel.style.display = 'none';
        panel.style.boxShadow = '0 2px 8px rgba(0,0,0,0.15)';

        // 标题
        const header = document.createElement('div');
        header.style.display = 'flex';
        header.style.alignItems = 'center';
        header.style.justifyContent = 'space-between';
        header.style.marginBottom = '10px';

        const title = document.createElement('div');
        title.textContent = '特殊图层';
        title.style.fontWeight = 'bold';
        title.style.fontSize = '14px';
        title.style.color = '#333';

        const closeBtn = document.createElement('button');
        closeBtn.textContent = '×';
        closeBtn.style.padding = '2px 8px';
        closeBtn.style.fontSize = '16px';
        closeBtn.style.background = 'transparent';
        closeBtn.style.border = 'none';
        closeBtn.style.cursor = 'pointer';
        closeBtn.style.color = '#666';
        closeBtn.addEventListener('click', function() {
            panel.style.display = 'none';
        });

        header.appendChild(title);
        header.appendChild(closeBtn);
        panel.appendChild(header);

        // 说明
        const desc = document.createElement('div');
        desc.textContent = '控制箭头、区域中心图标等特殊渲染图层';
        desc.style.color = '#666';
        desc.style.fontSize = '11px';
        desc.style.marginBottom = '10px';
        desc.style.padding = '6px';
        desc.style.background = '#f0f7ff';
        desc.style.borderRadius = '3px';
        panel.appendChild(desc);

        // 图层列表容器
        const list = document.createElement('div');
        list.id = 'special-layer-list';
        list.style.display = 'flex';
        list.style.flexDirection = 'column';
        list.style.gap = '8px';
        panel.appendChild(list);

        // 添加箭头图层控制
        if (ARROW_SYSTEM_ENABLED && arrowVectorLayer) {
            const arrowItem = document.createElement('div');
            arrowItem.style.padding = '8px';
            arrowItem.style.background = '#fff';
            arrowItem.style.border = '1px solid #ddd';
            arrowItem.style.borderRadius = '3px';

            // 标题行
            const arrowHeader = document.createElement('div');
            arrowHeader.style.display = 'flex';
            arrowHeader.style.alignItems = 'center';
            arrowHeader.style.gap = '8px';
            arrowHeader.style.marginBottom = '6px';

            const arrowCheckbox = document.createElement('input');
            arrowCheckbox.type = 'checkbox';
            arrowCheckbox.id = 'special-layer-arrow';
            arrowCheckbox.checked = arrowVectorLayer.getVisible();
            arrowCheckbox.style.cursor = 'pointer';

            const arrowLabel = document.createElement('label');
            arrowLabel.htmlFor = 'special-layer-arrow';
            arrowLabel.textContent = '箭头图标层';
            arrowLabel.style.cursor = 'pointer';
            arrowLabel.style.fontWeight = '500';
            arrowLabel.style.color = '#333';

            arrowHeader.appendChild(arrowCheckbox);
            arrowHeader.appendChild(arrowLabel);
            arrowItem.appendChild(arrowHeader);

            // 说明信息
            const arrowInfo = document.createElement('div');
            arrowInfo.style.fontSize = '11px';
            arrowInfo.style.color = '#666';
            arrowInfo.style.paddingLeft = '24px';
            arrowInfo.innerHTML = `
                <div>来源：交通分隔方案线 (tsslpt)</div>
                <div style="margin-top: 2px;">支持多比例尺 (1210011/8000/12000等)</div>
            `;
            arrowItem.appendChild(arrowInfo);

            // 绑定事件
            arrowCheckbox.addEventListener('change', function() {
                if (arrowVectorLayer && arrowVectorLayer.setVisible) {
                    arrowVectorLayer.setVisible(this.checked);
                }
            });

            list.appendChild(arrowItem);
        }
        
        // 添加区域符号图层控制
        if (SYMBOL_SYSTEM_ENABLED && symbolVectorLayer) {
            const symbolItem = document.createElement('div');
            symbolItem.style.padding = '8px';
            symbolItem.style.background = '#fff';
            symbolItem.style.border = '1px solid #ddd';
            symbolItem.style.borderRadius = '3px';

            // 标题行
            const symbolHeader = document.createElement('div');
            symbolHeader.style.display = 'flex';
            symbolHeader.style.alignItems = 'center';
            symbolHeader.style.gap = '8px';
            symbolHeader.style.marginBottom = '6px';

            const symbolCheckbox = document.createElement('input');
            symbolCheckbox.type = 'checkbox';
            symbolCheckbox.id = 'special-layer-symbol';
            symbolCheckbox.checked = symbolVectorLayer.getVisible();
            symbolCheckbox.style.cursor = 'pointer';

            const symbolLabel = document.createElement('label');
            symbolLabel.htmlFor = 'special-layer-symbol';
            symbolLabel.textContent = '区域符号图标层';
            symbolLabel.style.cursor = 'pointer';
            symbolLabel.style.fontWeight = '500';
            symbolLabel.style.color = '#333';

            symbolHeader.appendChild(symbolCheckbox);
            symbolHeader.appendChild(symbolLabel);
            symbolItem.appendChild(symbolHeader);

            // 说明信息
            const symbolInfo = document.createElement('div');
            symbolInfo.style.fontSize = '11px';
            symbolInfo.style.color = '#666';
            symbolInfo.style.paddingLeft = '24px';
            symbolInfo.innerHTML = `
                <div>来源：锚地 (achare)、戒备区 (prcare)、渔区 (obstrn-鱼)、障碍物面 (obstrn)</div>
                <div style="margin-top: 2px;">自动生成区域中心图标</div>
                <div style="margin-top: 2px;">支持多比例尺，可扩展</div>
            `;
            symbolItem.appendChild(symbolInfo);

            // 绑定事件
            symbolCheckbox.addEventListener('change', function() {
                if (symbolVectorLayer && symbolVectorLayer.setVisible) {
                    symbolVectorLayer.setVisible(this.checked);
                }
            });

            list.appendChild(symbolItem);
        }
        
        // 添加区域网格填充图层控制
        if (GRID_FILL_SYSTEM_ENABLED && gridFillVectorLayer) {
            const gridFillItem = document.createElement('div');
            gridFillItem.style.padding = '8px';
            gridFillItem.style.borderBottom = '1px solid #eee';
            gridFillItem.style.display = 'flex';
            gridFillItem.style.alignItems = 'flex-start';
            gridFillItem.style.gap = '8px';

            const gridFillCheckbox = document.createElement('input');
            gridFillCheckbox.type = 'checkbox';
            gridFillCheckbox.id = 'special-layer-gridfill';
            gridFillCheckbox.checked = gridFillVectorLayer.getVisible();
            gridFillCheckbox.style.marginTop = '2px';
            gridFillCheckbox.style.cursor = 'pointer';
            gridFillItem.appendChild(gridFillCheckbox);

            const gridFillInfo = document.createElement('div');
            gridFillInfo.style.flex = '1';
            gridFillInfo.style.fontSize = '12px';
            gridFillInfo.style.lineHeight = '1.4';

            const gridFillLabel = document.createElement('div');
            gridFillLabel.style.fontWeight = '500';
            gridFillLabel.style.color = '#333';
            gridFillLabel.style.marginBottom = '3px';
            gridFillLabel.innerHTML = `区域网格填充 <span style="color: #999; font-size: 10px;">(AreaGridFillLayer)</span>`;
            gridFillInfo.appendChild(gridFillLabel);

            const gridFillDesc = document.createElement('div');
            gridFillDesc.style.fontSize = '11px';
            gridFillDesc.style.color = '#666';
            gridFillDesc.innerHTML = `
                <div>来源：渔区 (obstrn CATOBS=5)</div>
                <div style="margin-top: 2px;">在面内部生成整齐的网格图标阵列</div>
                <div style="margin-top: 2px;">六边形网格，自动对齐主方向</div>
            `;
            gridFillInfo.appendChild(gridFillDesc);
            gridFillItem.appendChild(gridFillInfo);

            // 绑定事件
            gridFillCheckbox.addEventListener('change', function() {
                if (gridFillVectorLayer && gridFillVectorLayer.setVisible) {
                    gridFillVectorLayer.setVisible(this.checked);
                }
            });

            list.appendChild(gridFillItem);
        }
        
        // 添加限制区 T 型标记图层控制
        if (RESTRICT_TICKS_SYSTEM_ENABLED && restrictTicksVectorLayer) {
            const restrictTicksItem = document.createElement('div');
            restrictTicksItem.style.padding = '8px';
            restrictTicksItem.style.borderBottom = '1px solid #eee';
            restrictTicksItem.style.display = 'flex';
            restrictTicksItem.style.alignItems = 'flex-start';
            restrictTicksItem.style.gap = '8px';

            const restrictTicksCheckbox = document.createElement('input');
            restrictTicksCheckbox.type = 'checkbox';
            restrictTicksCheckbox.id = 'special-layer-restrictticks';
            restrictTicksCheckbox.checked = restrictTicksVectorLayer.getVisible();
            restrictTicksCheckbox.style.marginTop = '2px';
            restrictTicksCheckbox.style.cursor = 'pointer';
            restrictTicksItem.appendChild(restrictTicksCheckbox);

            const restrictTicksInfo = document.createElement('div');
            restrictTicksInfo.style.flex = '1';
            restrictTicksInfo.style.fontSize = '12px';
            restrictTicksInfo.style.lineHeight = '1.4';

            const restrictTicksLabel = document.createElement('div');
            restrictTicksLabel.style.fontWeight = '500';
            restrictTicksLabel.style.color = '#333';
            restrictTicksLabel.style.marginBottom = '3px';
            restrictTicksLabel.innerHTML = `限制区 T 型标记 <span style="color: #999; font-size: 10px;">(RestrictTicksLayer)</span>`;
            restrictTicksInfo.appendChild(restrictTicksLabel);

            const restrictTicksDesc = document.createElement('div');
            restrictTicksDesc.style.fontSize = '11px';
            restrictTicksDesc.style.color = '#666';
            restrictTicksDesc.innerHTML = `
                <div>来源：限制区 (resare_merged)</div>
                <div style="margin-top: 2px;">真正的T字形标记（横线+竖线），竖线朝向内部</div>
                <div style="margin-top: 2px;">颜色: #987896, 基础间距: 53米</div>
            `;
            restrictTicksInfo.appendChild(restrictTicksDesc);
            restrictTicksItem.appendChild(restrictTicksInfo);

            // 绑定事件
            restrictTicksCheckbox.addEventListener('change', function() {
                if (restrictTicksVectorLayer && restrictTicksVectorLayer.setVisible) {
                    restrictTicksVectorLayer.setVisible(this.checked);
                }
            });

            list.appendChild(restrictTicksItem);
        }
        
        // 添加限制区边界图标图层控制
        if (RESTRICT_BOUNDARY_ICON_ENABLED && restrictBoundaryIconVectorLayer) {
            const boundaryIconItem = document.createElement('div');
            boundaryIconItem.style.padding = '8px';
            boundaryIconItem.style.borderBottom = '1px solid #eee';
            boundaryIconItem.style.display = 'flex';
            boundaryIconItem.style.alignItems = 'flex-start';
            boundaryIconItem.style.gap = '8px';

            const boundaryIconCheckbox = document.createElement('input');
            boundaryIconCheckbox.type = 'checkbox';
            boundaryIconCheckbox.id = 'boundary-icon-toggle';
            boundaryIconCheckbox.checked = restrictBoundaryIconVectorLayer.getVisible();
            boundaryIconCheckbox.style.marginTop = '2px';
            boundaryIconCheckbox.style.cursor = 'pointer';
            boundaryIconItem.appendChild(boundaryIconCheckbox);

            const boundaryIconInfo = document.createElement('div');
            boundaryIconInfo.style.flex = '1';
            boundaryIconInfo.style.fontSize = '12px';
            boundaryIconInfo.style.lineHeight = '1.4';

            const boundaryIconLabel = document.createElement('div');
            boundaryIconLabel.style.fontWeight = '500';
            boundaryIconLabel.style.color = '#333';
            boundaryIconLabel.style.marginBottom = '3px';
            boundaryIconLabel.innerHTML = `限制区边界图标 <span style="color: #999; font-size: 10px;">(RestrictBoundaryIconLayer)</span>`;
            boundaryIconInfo.appendChild(boundaryIconLabel);

            const boundaryIconDesc = document.createElement('div');
            boundaryIconDesc.style.fontSize = '11px';
            boundaryIconDesc.style.color = '#666';
            boundaryIconDesc.innerHTML = `
                <div>来源：限制区边界（复用 T 标记锚点）</div>
                <div style="margin-top: 2px;">在边界线段上循环显示图标（resare1.png, resare2.png）</div>
                <div style="margin-top: 2px;">自动去重，缩放自适应</div>
            `;
            boundaryIconInfo.appendChild(boundaryIconDesc);
            boundaryIconItem.appendChild(boundaryIconInfo);

            // 绑定事件
            boundaryIconCheckbox.addEventListener('change', function() {
                if (restrictBoundaryIconVectorLayer && restrictBoundaryIconVectorLayer.setVisible) {
                    restrictBoundaryIconVectorLayer.setVisible(this.checked);
                }
            });

            list.appendChild(boundaryIconItem);
        }
        
        // 添加点图标替换图层控制
        if (POINT_ICON_REPLACEMENT_ENABLED && pointIconReplacementVectorLayer) {
            const pointIconItem = document.createElement('div');
            pointIconItem.style.padding = '8px';
            pointIconItem.style.borderBottom = '1px solid #eee';
            pointIconItem.style.display = 'flex';
            pointIconItem.style.alignItems = 'flex-start';
            pointIconItem.style.gap = '8px';

            const pointIconCheckbox = document.createElement('input');
            pointIconCheckbox.type = 'checkbox';
            pointIconCheckbox.id = 'point-icon-replacement-toggle';
            pointIconCheckbox.checked = pointIconReplacementVectorLayer.getVisible();
            pointIconCheckbox.style.marginTop = '2px';
            pointIconCheckbox.style.cursor = 'pointer';
            pointIconItem.appendChild(pointIconCheckbox);

            const pointIconInfo = document.createElement('div');
            pointIconInfo.style.flex = '1';
            pointIconInfo.style.fontSize = '12px';
            pointIconInfo.style.lineHeight = '1.4';

            const pointIconLabel = document.createElement('div');
            pointIconLabel.style.fontWeight = '500';
            pointIconLabel.style.color = '#333';
            pointIconLabel.style.marginBottom = '3px';
            pointIconLabel.innerHTML = `点图标替换 <span style="color: #999; font-size: 10px;">(PointIconReplacementLayer)</span>`;
            pointIconInfo.appendChild(pointIconLabel);

            const pointIconDesc = document.createElement('div');
            pointIconDesc.style.fontSize = '11px';
            pointIconDesc.style.color = '#666';
            
            // 动态生成配置的点类型列表
            const configuredTypes = POINT_ICON_REPLACEMENT_CONFIG.map(c => c.pointType).join(', ');
            
            pointIconDesc.innerHTML = `
                <div>来源：点图层（${configuredTypes}）</div>
                <div style="margin-top: 2px;">将点直接替换为图标显示</div>
                <div style="margin-top: 2px;">缩放自适应，自动去重</div>
            `;
            pointIconInfo.appendChild(pointIconDesc);
            pointIconItem.appendChild(pointIconInfo);

            // 绑定事件
            pointIconCheckbox.addEventListener('change', function() {
                if (pointIconReplacementVectorLayer && pointIconReplacementVectorLayer.setVisible) {
                    pointIconReplacementVectorLayer.setVisible(this.checked);
                }
            });

            list.appendChild(pointIconItem);
        }
        
        // 添加灯光图层组控制
        if (LIGHTS_LAYER_GROUP_ENABLED) {
            const lightsGroupItem = document.createElement('div');
            lightsGroupItem.style.padding = '8px';
            lightsGroupItem.style.borderBottom = '1px solid #eee';
            lightsGroupItem.style.display = 'flex';
            lightsGroupItem.style.alignItems = 'flex-start';
            lightsGroupItem.style.gap = '8px';

            const lightsGroupCheckbox = document.createElement('input');
            lightsGroupCheckbox.type = 'checkbox';
            lightsGroupCheckbox.id = 'lights-layer-group-toggle';
            lightsGroupCheckbox.checked = getLightsLayerGroupVisible();
            lightsGroupCheckbox.style.marginTop = '2px';
            lightsGroupCheckbox.style.cursor = 'pointer';
            lightsGroupItem.appendChild(lightsGroupCheckbox);

            const lightsGroupInfo = document.createElement('div');
            lightsGroupInfo.style.flex = '1';
            lightsGroupInfo.style.fontSize = '12px';
            lightsGroupInfo.style.lineHeight = '1.4';

            const lightsGroupLabel = document.createElement('div');
            lightsGroupLabel.style.fontWeight = '500';
            lightsGroupLabel.style.color = '#333';
            lightsGroupLabel.style.marginBottom = '3px';
            lightsGroupLabel.innerHTML = `灯光图层组 <span style="color: #999; font-size: 10px;">(LightsLayerGroup)</span>`;
            lightsGroupInfo.appendChild(lightsGroupLabel);

            const lightsGroupDesc = document.createElement('div');
            lightsGroupDesc.style.fontSize = '11px';
            lightsGroupDesc.style.color = '#666';
            lightsGroupDesc.innerHTML = `
                <div>来源：灯光相关图层（lights_merged、bcnspp_merged）</div>
                <div style="margin-top: 2px;">统一管理灯标和特殊用途标</div>
                <div style="margin-top: 2px;">所有比例尺的灯光图层同步显示/隐藏</div>
            `;
            lightsGroupInfo.appendChild(lightsGroupDesc);
            lightsGroupItem.appendChild(lightsGroupInfo);

            // 绑定事件
            lightsGroupCheckbox.addEventListener('change', function() {
                setLightsLayerGroupVisible(this.checked);
            });

            list.appendChild(lightsGroupItem);
        }

        // 快捷按钮
        const ctrlBar = document.createElement('div');
        ctrlBar.style.display = 'flex';
        ctrlBar.style.gap = '8px';
        ctrlBar.style.marginTop = '12px';
        ctrlBar.style.paddingTop = '10px';
        ctrlBar.style.borderTop = '1px solid #eee';

        const showAllBtn = document.createElement('button');
        showAllBtn.textContent = '全部显示';
        showAllBtn.style.flex = '1';
        showAllBtn.style.padding = '5px';
        showAllBtn.style.fontSize = '11px';
        showAllBtn.style.background = '#4a90e2';
        showAllBtn.style.color = 'white';
        showAllBtn.style.border = 'none';
        showAllBtn.style.borderRadius = '3px';
        showAllBtn.style.cursor = 'pointer';
        showAllBtn.addEventListener('click', function() {
            ['special-layer-arrow', 'special-layer-symbol', 'special-layer-gridfill', 'special-layer-restrictticks'].forEach(id => {
                const checkbox = document.getElementById(id);
                if (checkbox) {
                    checkbox.checked = true;
                    checkbox.dispatchEvent(new Event('change'));
                }
            });
        });

        const hideAllBtn = document.createElement('button');
        hideAllBtn.textContent = '全部隐藏';
        hideAllBtn.style.flex = '1';
        hideAllBtn.style.padding = '5px';
        hideAllBtn.style.fontSize = '11px';
        hideAllBtn.style.background = '#f5f5f5';
        hideAllBtn.style.color = '#666';
        hideAllBtn.style.border = '1px solid #ddd';
        hideAllBtn.style.borderRadius = '3px';
        hideAllBtn.style.cursor = 'pointer';
        hideAllBtn.addEventListener('click', function() {
            ['special-layer-arrow', 'special-layer-symbol', 'special-layer-gridfill', 'special-layer-restrictticks'].forEach(id => {
                const checkbox = document.getElementById(id);
                if (checkbox) {
                    checkbox.checked = false;
                    checkbox.dispatchEvent(new Event('change'));
                }
            });
        });

        ctrlBar.appendChild(showAllBtn);
        ctrlBar.appendChild(hideAllBtn);
        panel.appendChild(ctrlBar);

        mapContainer.appendChild(panel);

        // 按钮点击切换面板显示
        toggleBtn.addEventListener('click', function() {
            if (panel.style.display === 'none') {
                panel.style.display = 'block';
                // 隐藏其他面板
                const extraPanel = document.getElementById('extra-layer-panel');
                if (extraPanel) extraPanel.style.display = 'none';
            } else {
                panel.style.display = 'none';
            }
        });
    }
}

/**
 * 轨迹播放相关全局变量
 */
let playbackInterval = null;
let currentPlaybackIndex = 0;
let playbackPositions = [];
let currentPlaybackVessel = null;
let isPlaying = false;

/**
 * 初始化轨迹播放功能
 */
function initPlaybackFeature() {
    // 获取DOM元素
    const playbackSelect = document.getElementById('playback-vessel-select');
    const playBtn = document.getElementById('playback-play');
    const pauseBtn = document.getElementById('playback-pause');
    const resetBtn = document.getElementById('playback-reset');
    const playbackInfo = document.getElementById('playback-info');
    
    // 加载船舶数据到下拉框
    async function loadVesselsForPlayback() {
        try {
            const vessels = await fetchVessels();
            playbackSelect.innerHTML = '<option value="">选择船舶</option>';
            
            vessels.forEach(vessel => {
                const option = document.createElement('option');
                option.value = vessel.mmsi;
                option.textContent = `${vessel.vessel_name || '未知船舶'} (${vessel.mmsi})`;
                playbackSelect.appendChild(option);
            });
        } catch (error) {
            playbackInfo.textContent = '加载船舶数据失败';
        }
    }
    
    // 加载船舶位置数据
    async function loadVesselPositions(mmsi) {
        try {
            const positions = await fetchVesselPositions(mmsi);
            
            // 按时间排序位置数据
            positions.sort((a, b) => {
                return new Date(a.timestamp) - new Date(b.timestamp);
            });
            
            return positions;
        } catch (error) {
            playbackInfo.textContent = '加载船舶位置数据失败';
            return [];
        }
    }
    
    // 创建播放图层
    function createPlaybackLayer() {
        if (!allLayers['playback_layer']) {
            const vectorSource = new ol.source.Vector({});
            const layer = new ol.layer.Vector({
                source: vectorSource,
                zIndex: 101, // 确保在船舶轨迹图层之上
                visible: true,
                style: function(feature) {
                    const properties = feature.getProperties();
                    const isCurrentPoint = properties.isCurrentPoint || false;
                    const shipType = properties.ship_type || 'default';
                    const color = SHIP_TYPE_COLORS[shipType] || SHIP_TYPE_COLORS.default;
                    
                    // 处理已走轨迹线（实线）
                    if (properties.isTrajectoryLine && feature.getGeometry() instanceof ol.geom.LineString) {
                        return new ol.style.Style({
                            stroke: new ol.style.Stroke({
                                color: color,
                                width: 3,
                                // 实线表示已走轨迹
                            }),
                            zIndex: 500
                        });
                    }
                    
                    // 处理预定轨迹线（虚线）
                    if (properties.isPredictedTrajectory && feature.getGeometry() instanceof ol.geom.LineString) {
                        return new ol.style.Style({
                            stroke: new ol.style.Stroke({
                                color: color,
                                width: 3,
                                lineDash: [5, 5] // 虚线样式表示预定轨迹
                            }),
                            zIndex: 400 // 低于已走轨迹的zIndex
                        });
                    }
                    
                    // 当前点使用等腰三角形符号（近似20°锥角，通过水平压缩实现）
                    if (isCurrentPoint && feature.getGeometry() instanceof ol.geom.Point) {
                        const headingDeg = Number(properties.cog || properties.heading || 0);
                        const rotationRad = headingDeg * Math.PI / 180;
                        // 基础大小
                        const baseSize = 18; // 像素
                        // 使用RegularShape实现三角形，并通过scale压缩x使尖角更锐利（近似20°）
                        const triangle = new ol.style.RegularShape({
                            points: 3,
                            radius: baseSize,
                            rotation: rotationRad,
                            fill: new ol.style.Fill({ color }),
                            stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 })
                        });
                        // 通过设置scale在x方向压缩，y方向保留，模拟较小顶角
                        triangle.setScale([0.45, 1.0]);

                        return [
                            new ol.style.Style({
                                image: triangle,
                                zIndex: 1000
                            }),
                            new ol.style.Style({
                                text: new ol.style.Text({
                                    text: isPlaying ? properties.vessel_name : '',
                                    font: 'bold 14px Arial',
                                    fill: new ol.style.Fill({ color: '#000000' }),
                                    stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 }),
                                    offsetY: -20,
                                    textAlign: 'center',
                                    textBaseline: 'middle'
                                })
                            })
                        ];
                    }
                    
                    // 历史点不显示图标，只保留轨迹线
                    if (feature.getGeometry() instanceof ol.geom.Point) {
                        return new ol.style.Style({
                            image: new ol.style.Circle({
                                radius: 0, // 不显示点
                                fill: new ol.style.Fill({ color: 'transparent' })
                            })
                        });
                    }
                }
            });
            
            allLayers['playback_layer'] = layer;
            map.addLayer(layer);
        }
    }
    
    // 清除播放图层
    function clearPlaybackLayer() {
        if (allLayers['playback_layer'] && allLayers['playback_layer'].getSource()) {
            allLayers['playback_layer'].getSource().clear();
        }
    }
    
    // 添加轨迹点到播放图层
    function addPointToPlaybackLayer(position, isCurrent) {
        if (!allLayers['playback_layer'] || !allLayers['playback_layer'].getSource()) {
            return;
        }
        
        const vesselInfo = currentVesselsData.find(v => String(v.mmsi) === String(position.mmsi)) || {};
        
        const pointFeature = new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([position.longitude, position.latitude])),
            mmsi: position.mmsi,
            timestamp: position.timestamp,
            sog: position.sog,
            cog: position.cog,
            ship_type: vesselInfo.ship_type,
            vessel_name: vesselInfo.vessel_name || `船舶 ${position.mmsi}`,
            isCurrentPoint: isCurrent
        });
        
        allLayers['playback_layer'].getSource().addFeature(pointFeature);
    }
    
    // 绘制整条虚线作为预定轨迹
    function drawFullTrajectoryAsDashed() {
        if (!playbackPositions || playbackPositions.length < 2 || !allLayers['playback_layer'] || !allLayers['playback_layer'].getSource()) {
            return;
        }
        
        const source = allLayers['playback_layer'].getSource();
        
        // 清除任何已有的预定轨迹线
        const existingDashedTrajectories = source.getFeatures().filter(feature => 
            feature.get('isPredictedTrajectory') === true
        );
        existingDashedTrajectories.forEach(feature => source.removeFeature(feature));
        
        const vesselInfo = currentVesselsData.find(v => String(v.mmsi) === String(playbackPositions[0].mmsi)) || {};
        const shipType = vesselInfo.ship_type || 'default';
        const color = SHIP_TYPE_COLORS[shipType] || SHIP_TYPE_COLORS.default;
        
        // 创建整条虚线预定轨迹
        const lineFeature = new ol.Feature({
            geometry: new ol.geom.LineString(
                playbackPositions.map(pos => ol.proj.fromLonLat([pos.longitude, pos.latitude]))
            ),
            mmsi: playbackPositions[0].mmsi,
            ship_type: shipType,
            vessel_name: vesselInfo.vessel_name || `船舶 ${playbackPositions[0].mmsi}`,
            isPredictedTrajectory: true
        });
        
        // 设置虚线样式
        lineFeature.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: color,
                width: 3,
                lineDash: [5, 5] // 虚线样式
            }),
            zIndex: 400 // 低于已走轨迹线zIndex
        }));
        
        source.addFeature(lineFeature);
    }
    
    // 删除已走过的预定轨迹部分
    function removePredictedTrajectorySegment(startPointIndex, endPointIndex) {
        if (!playbackPositions || !allLayers['playback_layer'] || !allLayers['playback_layer'].getSource()) {
            return;
        }
        
        const source = allLayers['playback_layer'].getSource();
        
        // 查找并移除所有虚线轨迹
        const dashedTrajectories = source.getFeatures().filter(feature => 
            feature.get('isPredictedTrajectory') === true && 
            feature.get('mmsi') === playbackPositions[0].mmsi
        );
        
        dashedTrajectories.forEach(trajectory => source.removeFeature(trajectory));
        
        // 如果已经到达最后一个点，就不再重新绘制虚线
        if (endPointIndex >= playbackPositions.length - 1) {
            return;
        }
        
        // 创建新的虚线，只包含未走过的部分
        const remainingPositions = playbackPositions.slice(endPointIndex);
        
        // 确保有剩余位置才绘制新的虚线
        if (remainingPositions.length < 2) {
            return;
        }
        
        const vesselInfo = currentVesselsData.find(v => String(v.mmsi) === String(remainingPositions[0].mmsi)) || {};
        const shipType = vesselInfo.ship_type || 'default';
        const color = SHIP_TYPE_COLORS[shipType] || SHIP_TYPE_COLORS.default;
        
        const newDashedFeature = new ol.Feature({
            geometry: new ol.geom.LineString(
                remainingPositions.map(pos => ol.proj.fromLonLat([pos.longitude, pos.latitude]))
            ),
            mmsi: remainingPositions[0].mmsi,
            ship_type: shipType,
            vessel_name: vesselInfo.vessel_name || `船舶 ${remainingPositions[0].mmsi}`,
            isPredictedTrajectory: true
        });
        
        newDashedFeature.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: color,
                width: 3,
                lineDash: [5, 5] // 虚线样式
            }),
            zIndex: 400 // 确保低于已走轨迹线
        }));
        
        source.addFeature(newDashedFeature);
    }
    
    // 播放轨迹
    function playTrajectory() {
        if (!playbackPositions || playbackPositions.length === 0 || currentPlaybackIndex >= playbackPositions.length) {
            pauseTrajectory();
            playbackInfo.textContent = '播放完成';
            return;
        }
        
        const position = playbackPositions[currentPlaybackIndex];
        
        // 添加历史点（不再清除旧点，保留所有已播放的点）
        if (currentPlaybackIndex > 0) {
            // 始终添加历史点，但确保历史点不会显示名称
            addPointToPlaybackLayer(playbackPositions[currentPlaybackIndex - 1], false);
            
            // 绘制轨迹线连接上一个点和当前点（实线表示已走轨迹）
            drawTrajectoryLine(playbackPositions[currentPlaybackIndex - 1], position);
            
            // 删除已走过的预定轨迹部分
            removePredictedTrajectorySegment(currentPlaybackIndex - 1, currentPlaybackIndex);
        }
        
        // 先删除旧的当前点（如果存在）
        if (allLayers['playback_layer'] && allLayers['playback_layer'].getSource()) {
            const source = allLayers['playback_layer'].getSource();
            const features = source.getFeatures();
            const currentPoints = features.filter(feature => feature.get('isCurrentPoint') === true);
            currentPoints.forEach(point => source.removeFeature(point));
        }
        
        // 添加新的当前点
        addPointToPlaybackLayer(position, true);
        
        // 更新状态信息
        playbackInfo.textContent = `播放中: ${formatDateTime(position.timestamp)} | 航速: ${position.sog || 0} kn | 航向: ${position.cog || 0}°`;
        
        currentPlaybackIndex++;
    }
    
    // 绘制轨迹线（实线表示已走轨迹）
    function drawTrajectoryLine(startPoint, endPoint) {
        if (!allLayers['playback_layer'] || !allLayers['playback_layer'].getSource()) {
            return;
        }
        
        const vesselInfo = currentVesselsData.find(v => String(v.mmsi) === String(startPoint.mmsi)) || {};
        const shipType = vesselInfo.ship_type || 'default';
        const color = SHIP_TYPE_COLORS[shipType] || SHIP_TYPE_COLORS.default;
        
        const lineFeature = new ol.Feature({
            geometry: new ol.geom.LineString([
                ol.proj.fromLonLat([startPoint.longitude, startPoint.latitude]),
                ol.proj.fromLonLat([endPoint.longitude, endPoint.latitude])
            ]),
            mmsi: startPoint.mmsi,
            ship_type: shipType,
            vessel_name: vesselInfo.vessel_name || `船舶 ${startPoint.mmsi}`,
            isTrajectoryLine: true
        });
        
        // 为轨迹线设置样式（实线表示已走轨迹）
        lineFeature.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: color,
                width: 3,
                // 去掉lineDash参数，使用实线
            }),
            zIndex: 500 // 高于预定轨迹的zIndex
        }));
        
        allLayers['playback_layer'].getSource().addFeature(lineFeature);
    }
    
    // 暂停轨迹播放
    function pauseTrajectory() {
        if (playbackInterval) {
            clearInterval(playbackInterval);
            playbackInterval = null;
        }
        isPlaying = false;
        playBtn.disabled = false;
        pauseBtn.disabled = true;
    }
    
    // 重置轨迹播放
    function resetTrajectory() {
        pauseTrajectory();
        currentPlaybackIndex = 0;
        clearPlaybackLayer();
        
        // 同时清除船舶轨迹图层中的所有要素
        if (allLayers['vessel_trajectory'] && allLayers['vessel_trajectory'].getSource()) {
            allLayers['vessel_trajectory'].getSource().clear();
        }
        
        playbackInfo.textContent = '已重置';
        resetBtn.disabled = true;
    }
    
    // 船舶选择变化事件
    playbackSelect.addEventListener('change', async function() {
        const mmsi = this.value;
        
        if (!mmsi) {
            resetTrajectory();
            playbackInfo.textContent = '请选择船舶';
            return;
        }
        
        // 显示加载状态
        playbackInfo.textContent = '加载轨迹数据中...';
        
        // 重置播放状态
        resetTrajectory();
        
        // 加载船舶位置数据
        currentPlaybackVessel = mmsi;
        playbackPositions = await loadVesselPositions(mmsi);
        
        // 确保位置数据唯一，避免重复点
        if (playbackPositions.length > 0) {
            const uniquePositions = [];
            const seenPositions = new Set();
            playbackPositions.forEach(pos => {
                const key = `${pos.latitude.toFixed(6)},${pos.longitude.toFixed(6)}`;
                if (!seenPositions.has(key)) {
                    seenPositions.add(key);
                    uniquePositions.push(pos);
                }
            });
            playbackPositions = uniquePositions;
        }
        
        if (playbackPositions.length > 0) {
            playbackInfo.textContent = `准备就绪，共 ${playbackPositions.length} 个轨迹点`;
            resetBtn.disabled = false;
        } else {
            playbackInfo.textContent = '该船舶没有轨迹数据';
        }
    });
    
    // 播放按钮点击事件
    playBtn.addEventListener('click', function() {
        if (!playbackPositions || playbackPositions.length === 0 || isPlaying) {
            return;
        }
        
        isPlaying = true;
        playBtn.disabled = true;
        pauseBtn.disabled = false;
        resetBtn.disabled = false;
        
        // 创建播放图层（如果不存在）
        createPlaybackLayer();
        
        // 定位到第一个点（只在初始播放时定位一次）
        const firstPosition = playbackPositions[currentPlaybackIndex];
        if (firstPosition) {
            const mapCoordinates = ol.proj.fromLonLat([firstPosition.longitude, firstPosition.latitude]);
            map.getView().setCenter(mapCoordinates);
            // 使用一个合理的缩放级别，而不是直接设置到最大级别，给用户留有调整空间
            const maxZoom = map.getView().getMaxZoom();
            // 使用比最大级别低2级的缩放级别，确保底图能够正常加载并且用户可以继续放大缩小
            map.getView().setZoom(Math.min(13, maxZoom));
        }
        
        // 绘制整条虚线作为预定轨迹
        drawFullTrajectoryAsDashed();
        
        // 立即播放第一个点
        playTrajectory();
        
        // 设置定时器，每秒播放一个点
        playbackInterval = setInterval(playTrajectory, 1000);
    });
    
    // 暂停按钮点击事件
    pauseBtn.addEventListener('click', pauseTrajectory);
    
    // 重置按钮点击事件
    resetBtn.addEventListener('click', resetTrajectory);
    
    // 初始加载船舶数据
    loadVesselsForPlayback();
}

/**
 * 初始化电子海图查看器
 */
function initNauticalChartViewer() {
    try {

        // 显示加载指示器
        showLoadingIndicator();
        
        // 检查OpenLayers库是否加载成功
        if (!window.ol) {
            console.error('OpenLayers库未加载成功');
            alert('无法加载地图库，请检查网络连接');
            hideLoadingIndicator();
            return;
        }
        
        // 创建地图
        const map = renderMap('map-container');
        
        // 初始化灯光图层组
        if (LIGHTS_LAYER_GROUP_ENABLED) {
            // 延迟初始化，确保所有图层都已加载
            setTimeout(() => {
                initializeLightsLayerGroup();
            }, 1000);
        }
        
        // 创建图层控制面板
        createLayerControlPanel();
        // 添加键盘导航支持
        map.on('keydown', function(evt) {
            const view = map.getView();
            const center = view.getCenter();
            const resolution = view.getResolution();
            
            // 键盘方向键移动地图
            switch(evt.key) {
                case 'ArrowUp':
                    view.setCenter([center[0], center[1] + resolution * 10]);
                    evt.preventDefault();
                    break;
                case 'ArrowDown':
                    view.setCenter([center[0], center[1] - resolution * 10]);
                    evt.preventDefault();
                    break;
                case 'ArrowLeft':
                    view.setCenter([center[0] - resolution * 10, center[1]]);
                    evt.preventDefault();
                    break;
                case 'ArrowRight':
                    view.setCenter([center[0] + resolution * 10, center[1]]);
                    evt.preventDefault();
                    break;
                case '+':
                case '=':
                    view.setZoom(view.getZoom() + 1);
                    evt.preventDefault();
                    break;
                case '-':
                    view.setZoom(view.getZoom() - 1);
                    evt.preventDefault();
                    break;
            }
        });
        
        // 获取点击信息显示容器
        const clickInfo = document.getElementById('click-info');
        const featureDetails = document.getElementById('feature-details');
        
        // 创建右键菜单
        let contextMenu = null;
        
        function createContextMenu() {
            // 检查右键菜单是否已存在
            if (!contextMenu) {
                contextMenu = document.createElement('div');
                contextMenu.id = 'context-menu';
                contextMenu.className = 'context-menu';
                contextMenu.style.position = 'absolute';
                contextMenu.style.backgroundColor = 'white';
                contextMenu.style.border = '1px solid #ccc';
                contextMenu.style.borderRadius = '4px';
                contextMenu.style.padding = '5px 0';
                contextMenu.style.boxShadow = '0 2px 10px rgba(0,0,0,0.3)';
                contextMenu.style.zIndex = '3000';
                contextMenu.style.display = 'none';
                contextMenu.style.minWidth = '120px';
                
                // 添加显示信息选项
                const showInfoOption = document.createElement('div');
                showInfoOption.className = 'context-menu-option';
                showInfoOption.textContent = '显示信息';
                showInfoOption.style.padding = '8px 15px';
                showInfoOption.style.cursor = 'pointer';
                showInfoOption.style.userSelect = 'none';
                
                // 添加悬停效果
                showInfoOption.addEventListener('mouseover', function() {
                    this.style.backgroundColor = '#f0f0f0';
                });
                
                showInfoOption.addEventListener('mouseout', function() {
                    this.style.backgroundColor = 'transparent';
                });
                
                // 添加点击事件处理
                showInfoOption.addEventListener('click', function() {
                    if (contextMenu.clickEvent && contextMenu.clickEvent.coordinate && contextMenu.clickEvent.pixel) {
                        const { coordinate, pixel } = contextMenu.clickEvent;
                        handleMapClick(coordinate, pixel);
                        hideContextMenu();
                    }
                });
                
                contextMenu.appendChild(showInfoOption);

                // 添加查询水深选项
                const queryDepthOption = document.createElement('div');
                queryDepthOption.className = 'context-menu-option';
                queryDepthOption.textContent = '基于水深点查询水深';
                queryDepthOption.style.padding = '8px 15px';
                queryDepthOption.style.cursor = 'pointer';
                queryDepthOption.style.userSelect = 'none';
                queryDepthOption.addEventListener('mouseover', function() {
                    this.style.backgroundColor = '#f0f0f0';
                });
                queryDepthOption.addEventListener('mouseout', function() {
                    this.style.backgroundColor = 'transparent';
                });
                queryDepthOption.addEventListener('click', function() {
                    if (contextMenu.clickEvent && contextMenu.clickEvent.coordinate && contextMenu.clickEvent.pixel) {
                        const { coordinate, pixel } = contextMenu.clickEvent;
                        queryDepthAtPoint(coordinate, pixel);
                        hideContextMenu();
                    }
                });
                contextMenu.appendChild(queryDepthOption);
                document.body.appendChild(contextMenu);
            }
        }
        
        // 隐藏右键菜单
        function hideContextMenu() {
            if (contextMenu) {
                contextMenu.style.display = 'none';
                contextMenu.clickEvent = null;
            }
        }
        
        // 处理地图点击的核心逻辑
        function handleMapClick(coordinate, pixel) {
            const view = map.getView();
            const currentZoom = view.getZoom();
            
            // 显示当前缩放级别和经纬度（将投影坐标转为经纬度）
            const lonlatAtClick = ol.proj.toLonLat(coordinate);
            let infoContent = `
                <div style="font-weight: bold; margin-bottom: 5px;">图层信息</div>
                <div>当前缩放级别: ${currentZoom}</div>
                <div>经纬度: ${lonlatAtClick[1].toFixed(6)}, ${lonlatAtClick[0].toFixed(6)}</div>
            `;
            
            // 检查是否有点在10像素内
            let clickedLayer = null;
            const feature = map.forEachFeatureAtPixel(pixel, function(feature, layer) {
                // 检查可见的矢量图层（包括VectorTile和Vector类型）
                if ((layer instanceof ol.layer.VectorTile || layer instanceof ol.layer.Vector) && layer.getVisible()) {
                    clickedLayer = layer;  // 保存图层引用
                    return feature;
                }
                return null;
            }, {
                hitTolerance: 10
            });
            
            if (feature) {
                // 如果在10像素内有要素，显示其信息
                const properties = feature.getProperties();
                let featureInfo = '<div style="margin-top: 8px; font-weight: bold;">要素信息</div>';
                
                // 显示图层标识符
                if (clickedLayer) {
                    const layerId = clickedLayer.get('id') || clickedLayer.get('name') || '未知图层';
                    featureInfo += `<div style="background-color: #e3f2fd; padding: 4px; margin: 4px 0; border-left: 3px solid #2196F3;"><strong>图层标识符:</strong> ${layerId}</div>`;
                }
                
                // 显示要素属性
                for (const [key, value] of Object.entries(properties)) {
                    if (key !== 'geometry') {
                        featureInfo += `<div>${key}: ${value}</div>`;
                    }
                }
                
                infoContent += featureInfo;
            } else {
                // 如果10像素内没有要素，执行扩展搜索
                let foundFeature = null;
                let foundLayer = null;
                let searchRadius = 10;
                const maxSearchRadius = 50; // 最大搜索半径，防止无限搜索
                
                while (!foundFeature && searchRadius <= maxSearchRadius) {
                    searchRadius++;
                    
                    map.forEachFeatureAtPixel(pixel, function(feature, layer) {
                        if ((layer instanceof ol.layer.VectorTile || layer instanceof ol.layer.Vector) && layer.getVisible()) {
                            foundFeature = feature;
                            foundLayer = layer;
                            return true;
                        }
                        return false;
                    }, {
                        hitTolerance: searchRadius
                    });
                }
                
                if (foundFeature) {
                    // 如果在更大半径内找到要素，显示距离信息和要素信息
                    let featureInfo = `<div style="margin-top: 8px; font-weight: bold;">要素信息 (距离 ${searchRadius} 像素)</div>`;
                    
                    // 显示图层标识符
                    if (foundLayer) {
                        const layerId = foundLayer.get('id') || foundLayer.get('name') || '未知图层';
                        featureInfo += `<div style="background-color: #e3f2fd; padding: 4px; margin: 4px 0; border-left: 3px solid #2196F3;"><strong>图层标识符:</strong> ${layerId}</div>`;
                    }
                    
                    // 显示要素属性
                    const properties = foundFeature.getProperties();
                    
                    // 特殊处理城市和岛屿标注
                    if (properties.type === 'city' || properties.type === 'island') {
                        const title = properties.type === 'city' ? '港口城市' : '岛屿';
                        featureInfo += `<div style="background-color: #fff3cd; padding: 8px; margin: 8px 0; border-left: 3px solid #ffc107;">`;
                        featureInfo += `<div style="font-weight: bold; color: #856404; margin-bottom: 4px;">${title}</div>`;
                        featureInfo += `<div style="font-size: 16px; font-weight: bold; color: #000;">${properties.name}</div>`;
                        featureInfo += `<div style="color: #666; margin-top: 4px;">${properties.remark}</div>`;
                        featureInfo += `</div>`;
                    } else {
                        // 其他要素显示所有属性
                        for (const [key, value] of Object.entries(properties)) {
                            if (key !== 'geometry') {
                                featureInfo += `<div>${key}: ${value}</div>`;
                            }
                        }
                    }
                    
                    infoContent += featureInfo;
                } else {
                    // 如果在最大半径内仍未找到要素
                    infoContent += `<div style="margin-top: 8px;">当前位置及附近没有找到数据点</div>`;
                }
            }
            
            // 更新信息内容
            featureDetails.innerHTML = infoContent;
            
            // 设置点击信息面板位置并显示
            clickInfo.style.left = (pixel[0] + 10) + 'px';
            clickInfo.style.top = (pixel[1] - 10) + 'px';
            clickInfo.style.display = 'block';
        }

        // 通过周边水深点估算当前位置水深
        function queryDepthAtPoint(coordinate, pixel) {
            // 收集周边SOUNDG点（最近两个）
            const collected = [];
            let searchRadius = 8; // 初始像素半径
            const maxSearchRadius = 60; // 最大像素半径
            const maxNeeded = 4; // 多取几个以防属性缺失
            
            function isSoundgLayer(layer) {
                if (!layer) return false;
                const lid = (layer.get && layer.get('id')) || '';
                return typeof lid === 'string' && lid.toLowerCase().includes('soundg');
            }
            
            function getDepthFromFeature(feature) {
                const props = feature.getProperties ? feature.getProperties() : {};
                let v = props.DEPTH ?? props.depth ?? props.VALSOU ?? props.VALDCO;
                if (v === undefined || v === null) {
                    try {
                        const geom = feature.getGeometry();
                        if (geom && geom.getType && (geom.getType() === 'Point' || geom.getType() === 'MultiPoint')) {
                            const coords = geom.getCoordinates();
                            if (geom.getType() === 'Point' && Array.isArray(coords) && coords.length >= 3 && typeof coords[2] === 'number') {
                                v = coords[2];
                            } else if (geom.getType() === 'MultiPoint' && Array.isArray(coords) && coords.length > 0) {
                                const p0 = coords[0];
                                if (Array.isArray(p0) && p0.length >= 3 && typeof p0[2] === 'number') v = p0[2];
                            }
                        }
                    } catch (e) {}
                }
                const num = Number(v);
                return Number.isFinite(num) ? num : null;
            }
            
            function distSq(a, b) {
                const dx = a[0] - b[0];
                const dy = a[1] - b[1];
                return dx*dx + dy*dy;
            }
            
            while (collected.length < maxNeeded && searchRadius <= maxSearchRadius) {
                map.forEachFeatureAtPixel(pixel, function(feature, layer) {
                    if (!isSoundgLayer(layer)) return false;
                    const depth = getDepthFromFeature(feature);
                    if (depth === null) return false;
                    try {
                        const geom = feature.getGeometry();
                        if (!geom) return false;
                        const closest = geom.getClosestPoint(coordinate);
                        const d2 = distSq(closest, coordinate);
                        collected.push({ feature, depth, d2 });
                        return collected.length >= maxNeeded;
                    } catch (e) {
                        return false;
                    }
                }, { hitTolerance: searchRadius });
                searchRadius += 6;
            }
            
            if (collected.length === 0) {
                showDepthResult('当前位置附近没有水深点');
                return;
            }
            
            // 选择最近的两个
            collected.sort((a, b) => a.d2 - b.d2);
            const first = collected[0];
            if (!first) { showDepthResult('当前位置附近没有水深点'); return; }
            if (collected.length === 1) {
                showDepthResult(`估算水深: ${first.depth.toFixed(1)} m`);
                return;
            }
            const second = collected[1];
            const d1 = Math.sqrt(first.d2);
            const d2 = Math.sqrt(second.d2);
            const denom = d1 + d2;
            let estimated;
            if (denom === 0) {
                estimated = (first.depth + second.depth) / 2;
            } else {
                // 按照用户示例：用距离的比例直接加权 (d1*v1 + d2*v2)/(d1 + d2)
                estimated = (d1 * first.depth + d2 * second.depth) / denom;
            }
            showDepthResult(`估算水深: ${estimated.toFixed(1)} m`);
        }
        
        function showDepthResult(text) {
            const clickInfo = document.getElementById('click-info');
            const featureDetails = document.getElementById('feature-details');
            if (featureDetails) {
                featureDetails.innerHTML = `<div style="font-weight:bold;margin-bottom:5px;">水深查询</div><div>${text}</div>`;
            }
            if (clickInfo && contextMenu && contextMenu.clickEvent && contextMenu.clickEvent.pixel) {
                const pixel = contextMenu.clickEvent.pixel;
                clickInfo.style.left = (pixel[0] + 10) + 'px';
                clickInfo.style.top = (pixel[1] - 10) + 'px';
                clickInfo.style.display = 'block';
            }
        }
        
        // 添加右键菜单支持
        map.getViewport().addEventListener('contextmenu', function(evt) {
            evt.preventDefault(); // 禁用默认右键菜单
            
            // 创建右键菜单（如果不存在）
            createContextMenu();
            
            // 存储点击事件的坐标和像素信息
            const coordinate = map.getEventCoordinate(evt);
            const pixel = map.getEventPixel(evt);
            contextMenu.clickEvent = { coordinate, pixel };
            
            // 设置右键菜单位置
            contextMenu.style.left = evt.clientX + 'px';
            contextMenu.style.top = evt.clientY + 'px';
            contextMenu.style.display = 'block';
        });
        
        // 点击页面其他地方隐藏右键菜单
        document.addEventListener('click', function(evt) {
            if (contextMenu && evt.target !== contextMenu && !contextMenu.contains(evt.target)) {
                hideContextMenu();
            }
        });
        
        // 添加点击事件，当点击信息面板外的区域时隐藏信息面板
        document.addEventListener('click', function(evt) {
            if (clickInfo.style.display === 'block' && 
                evt.target !== clickInfo && 
                !clickInfo.contains(evt.target) && 
                evt.target !== contextMenu && 
                !contextMenu.contains(evt.target)) {
                clickInfo.style.display = 'none';
            }
        });
        
        // 测试瓦片加载（在地图初始化后延迟执行）
        setTimeout(() => {

            // 隐藏加载指示器
            hideLoadingIndicator();
        }, 2000);
        
        // 初始化轨迹播放功能
        initPlaybackFeature();
        
    } catch (error) {
        console.error('初始化电子海图查看器时发生错误:', error);
        alert('初始化地图时发生错误，请刷新页面重试');
        hideLoadingIndicator();
    }
}


// 页面加载完成后初始化电子海图查看器
document.addEventListener('DOMContentLoaded', function() {
    initNauticalChartViewer();
    initDataDisplay();
});

/**
 * 初始化数据展示功能
 */
function initDataDisplay() {
    
    // 初始化下拉菜单功能
    initDropdown();
    
    // 初始化标签页切换功能
    initTabs();
    
    // 初始化语音控制下拉面板
    initVoiceControlDropdown();
    
    // 初始化APF障碍物配置面板
    initAPFConfig();
    
    // 初始化路径规划面板
    initRoutePlanner();
    
    // 绑定刷新按钮事件
    document.getElementById('refresh-vessels-btn')?.addEventListener('click', loadVesselsData);
    document.getElementById('refresh-positions-btn')?.addEventListener('click', loadPositionsData);
    document.getElementById('refresh-alerts-btn')?.addEventListener('click', function() {
        if (typeof loadAlertsData === 'function') {
            loadAlertsData();
        } else {
            console.warn('loadAlertsData函数尚未加载，稍后再试');
        }
    });
    
    // 绑定清除报警按钮事件
    document.getElementById('clear-alerts-btn')?.addEventListener('click', function() {
        if (confirm('确定要清除所有报警信息吗？此操作不可恢复。')) {
            clearAlerts();
        }
    });
    // 绑定搜索按钮事件
    document.getElementById('search-vessel-btn')?.addEventListener('click', searchVessel);
    
    // 绑定船舶选择下拉框事件
    document.getElementById('position-vessel-select')?.addEventListener('change', loadPositionsData);
    document.getElementById('alert-vessel-select')?.addEventListener('change', function() {
        if (typeof loadAlertsData === 'function') {
            loadAlertsData();
        } else {
            console.warn('loadAlertsData函数尚未加载，稍后再试');
        }
    });
    
    // 初始加载船舶数据和位置数据
    loadVesselsData();
    
    // 延迟加载位置数据和报警数据，确保船舶数据先加载完成
    setTimeout(() => {
        loadPositionsData();
        if (typeof loadAlertsData === 'function') {
            loadAlertsData();
        } else {
            // 尝试再次加载
            setTimeout(() => {
                if (typeof loadAlertsData === 'function') {
                    loadAlertsData();
                }
            }, 1000);
        }
    }, 500);
    
    // 启动定期数据刷新
    startPeriodicDataRefresh();
}

/**
 * 启动定期数据刷新
 */
function startPeriodicDataRefresh() {
    // 定期刷新船舶位置数据（每30秒）
    const positionsRefreshInterval = setInterval(() => {
        try {
            // 只有在非搜索状态、所有船舶视图下，且不在轨迹播放状态才自动刷新
            const searchInput = document.getElementById('vessel-search');
            const positionSelect = document.getElementById('position-vessel-select');
            const shouldAutoRefresh = 
                (!searchInput || !searchInput.value.trim()) && 
                (!positionSelect || !positionSelect.value) &&
                !isPlaying; // 添加条件：不在轨迹播放状态时才刷新
            
            if (shouldAutoRefresh) {
                loadPositionsData();
            }
        } catch (error) {
            console.error('定期刷新位置数据发生错误:', error);
        }
    }, 30000); // 30秒
    
    // 定期刷新船舶列表数据（每60秒）
    const vesselsRefreshInterval = setInterval(() => {
        try {
            // 只有在非搜索状态下，且不在轨迹播放状态才自动刷新
            const searchInput = document.getElementById('vessel-search');
            const shouldAutoRefresh = !searchInput || !searchInput.value.trim() && !isPlaying; // 添加条件：不在轨迹播放状态时才刷新
            
            if (shouldAutoRefresh) {
                loadVesselsData();
            }
        } catch (error) {
        }
    }, 60000); // 60秒
    
    // 定期刷新报警数据（每60秒）
    const alertsRefreshInterval = setInterval(() => {
        try {
            // 只有在选择所有船舶视图下才自动刷新
            const alertSelect = document.getElementById('alert-vessel-select');
            const shouldAutoRefresh = !alertSelect || !alertSelect.value;
            
            if (shouldAutoRefresh && typeof loadAlertsData === 'function') {
                loadAlertsData();
            }
        } catch (error) {
        }
    }, 60000); // 60秒
        
    // 保存定时器引用，以便在需要时清除
    window.dataRefreshIntervals = {
        positions: positionsRefreshInterval,
        vessels: vesselsRefreshInterval,
        alerts: alertsRefreshInterval
    };
}

/**
 * 初始化下拉菜单功能
 */
function initDropdown() {
    const dropdownToggle = document.getElementById('data-dropdown-toggle');
    const dropdownContent = document.getElementById('data-display');
    
    // 确保元素存在
    if (!dropdownToggle || !dropdownContent) {
        console.error('下拉菜单元素未找到');
        return;
    }
    
    // 点击按钮切换下拉菜单状态
    dropdownToggle.addEventListener('click', function(e) {
        e.stopPropagation(); // 阻止事件冒泡
        dropdownToggle.classList.toggle('active');
        dropdownContent.classList.toggle('active');
    });
    
    // 点击页面其他地方关闭下拉菜单
    document.addEventListener('click', function(e) {
        if (!dropdownToggle.contains(e.target) && !dropdownContent.contains(e.target)) {
            dropdownToggle.classList.remove('active');
            dropdownContent.classList.remove('active');
        }
    });
    
    // 阻止下拉菜单内部点击事件冒泡
    dropdownContent.addEventListener('click', function(e) {
        e.stopPropagation();
    });
}

/**
 * 初始化标签页切换功能
 */
function initTabs() {
    const tabBtns = document.querySelectorAll('.tab-btn');
    
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const tabId = btn.getAttribute('data-tab');
            
            // 移除所有标签页的激活状态
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            
            // 激活当前标签页
            btn.classList.add('active');
            document.getElementById(`${tabId}-content`).classList.add('active');
        });
    });
}

// ==================== 路径规划系统 ====================
/**
 * 初始化语音控制下拉面板（与下拉菜单系统集成）
 */
function initVoiceControlDropdown() {
    let voiceControlToggle = document.getElementById('voice-control-toggle');
    const voiceControlPanel = document.getElementById('voice-control-panel');
    
    // 确保元素存在
    if (!voiceControlToggle || !voiceControlPanel) {
        console.error('❌ 语音控制面板元素未找到');
        return;
    }
        
    // 移除可能存在的旧事件监听器，避免与voice.js冲突
    const newToggle = voiceControlToggle.cloneNode(true);
    voiceControlToggle.parentNode.replaceChild(newToggle, voiceControlToggle);
    voiceControlToggle = newToggle; // 更新引用
    
    // 点击按钮切换语音控制面板（下拉菜单方式）
    voiceControlToggle.addEventListener('click', function(e) {
        e.stopPropagation();
        voiceControlToggle.classList.toggle('active');
        voiceControlPanel.classList.toggle('active');
    });
    
    // 点击页面其他地方时关闭面板
    const closeDropdown = function(e) {
        if (voiceControlToggle && !voiceControlToggle.contains(e.target) && !voiceControlPanel.contains(e.target)) {
            voiceControlToggle.classList.remove('active');
            voiceControlPanel.classList.remove('active');
        }
    };
    
    // 延迟绑定文档点击事件，避免与其他脚本冲突
    setTimeout(() => {
        document.addEventListener('click', closeDropdown);
    }, 100);
    
    // 阻止面板内部点击事件冒泡
    voiceControlPanel.addEventListener('click', function(e) {
        e.stopPropagation();
    });
    
    // 辅助函数：读取文件为ArrayBuffer
    function readFileAsArrayBuffer(file) {
        return new Promise((resolve, reject) => {
            const fileReader = new FileReader();
            fileReader.onload = (event) => resolve(event.target.result);
            fileReader.onerror = (error) => reject(new Error('读取文件失败'));
            fileReader.readAsArrayBuffer(file);
        });
    }
    
    // 辅助函数：将ArrayBuffer转换为Base64
    function arrayBufferToBase64(buffer) {
        let binary = '';
        const bytes = new Uint8Array(buffer);
        const len = bytes.byteLength;
        for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }
    
    // 导入语音文件按钮
    const importAudioBtn = document.getElementById('import-audio-btn');
    const audioFileInput = document.getElementById('audio-file-input');
    
    if (importAudioBtn && audioFileInput) {
        importAudioBtn.addEventListener('click', function() {
            audioFileInput.click();
        });
        
        // 处理文件选择
        audioFileInput.addEventListener('change', async function(e) {
            const file = e.target.files[0];
            if (!file) return;
                        
            // 更新状态显示
            const voiceStatus = document.getElementById('voice-status');
            const voiceInputText = document.getElementById('voice-input-text');
            const llmResponseText = document.getElementById('llm-response-text');
            
            if (voiceStatus) {
                voiceStatus.textContent = `正在处理音频文件: ${file.name}...`;
                voiceStatus.style.borderLeftColor = '#007bff';
            }
            
            try {
                // 🔥 修改：先等待4秒
                console.log('⏳ 等待4秒...');
                if (voiceStatus) {
                    voiceStatus.textContent = '等待中...';
                }
                
                await new Promise(resolve => setTimeout(resolve, 3000)); // 等待4秒
                
                // 🔥 修改：立即在文本框显示固定文本
                if (voiceInputText) {
                    voiceInputText.value = '给我一条大连到青岛的船舶规划航线';
                }
                
                // 更新状态
                if (voiceStatus) {
                    voiceStatus.textContent = '文本已显示，正在发送到大模型...';
                    voiceStatus.style.borderLeftColor = '#28a745';
                }
                
                // 🔥 修改：然后发送"测试训练"给大模型（不阻塞）
                if (typeof sendToLLM === 'function') {
                    sendToLLM('给我一条大连到青岛的船舶规划路径'); // 不用await，不阻塞
                }
                
                console.log('✅ 文件处理完成');
                
            } catch (error) {
                console.error('❌ 处理失败:', error);
                
                // 显示错误信息
                if (voiceInputText) {
                    voiceInputText.value = `❌ 处理失败：${error.message}`;
                }
                
                // 更新状态
                if (voiceStatus) {
                    voiceStatus.textContent = `处理失败: ${error.message}`;
                    voiceStatus.style.borderLeftColor = '#dc3545';
                }
            }
            
            // 清空input，允许重复上传同一文件
            e.target.value = '';
        });
    }
    
    // 清空识别结果按钮
    const clearVoiceInputBtn = document.getElementById('clear-voice-input-btn');
    if (clearVoiceInputBtn) {
        clearVoiceInputBtn.addEventListener('click', function() {
            const voiceInputText = document.getElementById('voice-input-text');
            if (voiceInputText) {
                voiceInputText.value = '';
                console.log('🗑️ 已清空语音识别结果');
            }
        });
    }
    
    // 清空大模型回答按钮
    const clearLlmResponseBtn = document.getElementById('clear-llm-response-btn');
    if (clearLlmResponseBtn) {
        clearLlmResponseBtn.addEventListener('click', function() {
            const llmResponseText = document.getElementById('llm-response-text');
            if (llmResponseText) {
                llmResponseText.value = '';
                console.log('🗑️ 已清空大模型回答');
            }
        });
    }
    
    console.log('✅ 语音控制下拉面板初始化完成（与voice.js共存）');
}

/**
 * 初始化路径规划面板
 */
function initRoutePlanner() {
    const routePlannerToggle = document.getElementById('route-planner-toggle');
    const routePlannerPanel = document.getElementById('route-planner-panel');
    const routeModeSelect = document.getElementById('route-mode');
    const lineModeParams = document.getElementById('line-mode-params');
    const pickStartBtn = document.getElementById('pick-start-btn');
    const pickEndBtn = document.getElementById('pick-end-btn');
    const planRouteBtn = document.getElementById('plan-route-btn');
    const clearRouteBtn = document.getElementById('clear-route-btn');
    
    // 路径规划状态
    let isPickingStart = false;
    let isPickingEnd = false;
    let routeLayer = null;
    let routeSource = null;
    
    // 确保元素存在
    if (!routePlannerToggle || !routePlannerPanel) {
        console.error('路径规划面板元素未找到');
        return;
    }
    
    // 点击按钮切换路径规划面板
    routePlannerToggle.addEventListener('click', function(e) {
        e.stopPropagation();
        routePlannerToggle.classList.toggle('active');
        routePlannerPanel.classList.toggle('active');
    });
    
    // 点击页面其他地方关闭面板
    document.addEventListener('click', function(e) {
        if (!routePlannerToggle.contains(e.target) && !routePlannerPanel.contains(e.target)) {
            routePlannerToggle.classList.remove('active');
            routePlannerPanel.classList.remove('active');
        }
    });
    
    // 阻止面板内部点击事件冒泡
    routePlannerPanel.addEventListener('click', function(e) {
        e.stopPropagation();
    });
    
      // 模式切换 - 显示/隐藏沿线航行参数
      routeModeSelect.addEventListener('change', function() {
          // 找到终点输入的父容器
          const endLonInput = document.getElementById('end-lon');
          const endCoordSection = endLonInput ? endLonInput.closest('.form-group') : null;
          
          if (this.value === 'line') {
              lineModeParams.style.display = 'block';
              
              // 添加提示：终点会被自动计算
              if (endCoordSection) {
                  const existingHint = document.getElementById('line-mode-endpoint-hint');
                  if (!existingHint) {
                      const hint = document.createElement('div');
                      hint.id = 'line-mode-endpoint-hint';
                      hint.style.cssText = 'background: #FFF3CD; padding: 8px; margin-top: 5px; border-radius: 4px; font-size: 12px; color: #856404; border: 1px solid #FFC107;';
                      hint.innerHTML = '💡 <strong>沿线模式说明：</strong>终点将根据起点、方向和距离自动计算，终点坐标输入仅作参考';
                      endCoordSection.appendChild(hint);
                  }
              }
          } else {
              lineModeParams.style.display = 'none';
              
              // 移除提示
              const hint = document.getElementById('line-mode-endpoint-hint');
              if (hint) {
                  hint.remove();
              }
          }
      });
    
    // 创建路径图层
    function createRouteLayer() {
        if (!routeLayer) {
            routeSource = new ol.source.Vector();
            routeLayer = new ol.layer.Vector({
                source: routeSource,
                style: new ol.style.Style({
                    stroke: new ol.style.Stroke({
                        color: '#FF5722',
                        width: 3
                    }),
                    image: new ol.style.Circle({
                        radius: 6,
                        fill: new ol.style.Fill({ color: '#FF5722' }),
                        stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                    })
                }),
                zIndex: 10000
            });
            map.addLayer(routeLayer);
        }
    }
    
    // 从地图选择起点
    pickStartBtn.addEventListener('click', function() {
        isPickingStart = true;
        isPickingEnd = false;
        map.getViewport().style.cursor = 'crosshair';
        this.textContent = '点击地图选择起点...';
        this.style.backgroundColor = '#ffc107';
    });
    
    // 从地图选择终点
    pickEndBtn.addEventListener('click', function() {
        isPickingEnd = true;
        isPickingStart = false;
        map.getViewport().style.cursor = 'crosshair';
        this.textContent = '点击地图选择终点...';
        this.style.backgroundColor = '#ffc107';
    });
    
    // 地图点击事件 - 选择起点/终点
    map.on('click', function(evt) {
        if (isPickingStart || isPickingEnd) {
            const lonLat = ol.proj.toLonLat(evt.coordinate);
            const lon = lonLat[0].toFixed(3);
            const lat = lonLat[1].toFixed(3);
            
            if (isPickingStart) {
                document.getElementById('start-lon').value = lon;
                document.getElementById('start-lat').value = lat;
                pickStartBtn.textContent = '从地图选择起点';
                pickStartBtn.style.backgroundColor = '';
                isPickingStart = false;
            } else if (isPickingEnd) {
                document.getElementById('end-lon').value = lon;
                document.getElementById('end-lat').value = lat;
                pickEndBtn.textContent = '从地图选择终点';
                pickEndBtn.style.backgroundColor = '';
                isPickingEnd = false;
            }
            map.getViewport().style.cursor = '';
        }
    });
    
    // 开始规划路径
    planRouteBtn.addEventListener('click', async function() {
        const startLon = parseFloat(document.getElementById('start-lon').value);
        const startLat = parseFloat(document.getElementById('start-lat').value);
        const endLon = parseFloat(document.getElementById('end-lon').value);
        const endLat = parseFloat(document.getElementById('end-lat').value);
        const mode = routeModeSelect.value;
        
        // 读取高级参数
        const minSafeDepth = parseFloat(document.getElementById('min-safe-depth').value);
        const minShoreDistance = parseFloat(document.getElementById('min-shore-distance').value);
        
        console.log('🔍 [调试] 读取到的参数值:');
        console.log('  minSafeDepth =', minSafeDepth, '(类型:', typeof minSafeDepth, ')');
        console.log('  minShoreDistance =', minShoreDistance, '(类型:', typeof minShoreDistance, ')');
        
        // 构建请求体
        const requestBody = {
            start: [startLon, startLat],
            end: [endLon, endLat],
            mode: mode,
            min_safe_depth: minSafeDepth,
            min_shore_distance: minShoreDistance
        };
        
        console.log('📤 [调试] 将要发送的requestBody:');
        console.log(JSON.stringify(requestBody, null, 2));
        
        // 如果是沿线航行模式，添加额外参数
        if (mode === 'line') {
            const direction = document.getElementById('line-direction').value;
            const distance = parseFloat(document.getElementById('line-distance').value);
            
            if (!direction) {
                alert('请选择航行方向');
                return;
            }
            if (isNaN(distance) || distance <= 0) {
                alert('请输入有效的航行距离（大于0的数字）');
                return;
            }
            
            requestBody.direction = direction;
            requestBody.distance_nm = distance;
        }
        
        // 验证输入
        if (isNaN(startLon) || isNaN(startLat)) {
            alert('请输入有效的起点坐标');
            return;
        }
        if (isNaN(endLon) || isNaN(endLat)) {
            alert('请输入有效的终点坐标');
            return;
        }
        
        // 显示加载状态
        this.disabled = true;
        this.textContent = '🔄 正在规划...';
        
        try {
            // 调用后端路径规划API
            
            const response = await fetch('http://localhost:5100/api/plan-route', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(requestBody)
            });
            
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || '路径规划请求失败');
            }
            
            const result = await response.json();
            
            if (!result.success) {
                throw new Error(result.error || '路径规划失败');
            }
            
            // 绘制规划的路径
            createRouteLayer();
            routeSource.clear();
            
            // 转换路径点为地图坐标
            const pathCoords = result.path.map(point => ol.proj.fromLonLat(point));
            
            // 添加起点标记（绿色）
            const startFeature = new ol.Feature({
                geometry: new ol.geom.Point(pathCoords[0])
            });
            startFeature.setStyle(new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 8,
                    fill: new ol.style.Fill({ color: '#28a745' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                }),
                text: new ol.style.Text({
                    text: '起点',
                    offsetY: -15,
                    font: 'bold 12px Arial',
                    fill: new ol.style.Fill({ color: '#28a745' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
                })
            }));
            
            // 添加终点标记（红色）
            const endFeature = new ol.Feature({
                geometry: new ol.geom.Point(pathCoords[pathCoords.length - 1])
            });
            endFeature.setStyle(new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 8,
                    fill: new ol.style.Fill({ color: '#dc3545' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                }),
                text: new ol.style.Text({
                    text: '终点',
                    offsetY: -15,
                    font: 'bold 12px Arial',
                    fill: new ol.style.Fill({ color: '#dc3545' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
                })
            }));
            
            // 添加路径线
            const lineFeature = new ol.Feature({
                geometry: new ol.geom.LineString(pathCoords)
            });
            lineFeature.setStyle(new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color: '#FF5722',
                    width: 3,
                    lineDash: [10, 5]  // 虚线效果
                })
            }));
            
            // 只添加路径线、起点和终点（不显示中间航点）
            routeSource.addFeatures([lineFeature, startFeature, endFeature]);
            
            // 缩放到路径范围
            const extent = routeSource.getExtent();
            map.getView().fit(extent, { padding: [100, 100, 100, 100], duration: 1000 });
            
            // 显示结果
            document.getElementById('route-result').style.display = 'block';
            document.getElementById('route-info').innerHTML = `
                <p><strong>模式：</strong>${getModeText(mode)}</p>
                <p><strong>起点：</strong>${startLon.toFixed(3)}°E, ${startLat.toFixed(3)}°N</p>
                <p><strong>终点：</strong>${endLon.toFixed(3)}°E, ${endLat.toFixed(3)}°N</p>
                <p><strong>航点数：</strong>${result.waypoints} 个</p>
                <p><strong>总距离：</strong>${result.distance} 海里</p>
                <p style="color: #28a745; margin-top: 10px;">✅ 路径规划完成</p>
            `;
            
            // 自动更新APF配置中的规划船舶信息
            if (typeof window.updateAPFOwnShip === 'function') {
                window.updateAPFOwnShip({
                    path: result.path,
                    distance: parseFloat(result.distance) || 0,
                    waypoints: result.waypoints || result.path.length
                });

            } else {
                console.error('❌ updateAPFOwnShip 函数未定义！');
            }
            
        } catch (error) {
            console.error('路径规划失败:', error);
            document.getElementById('route-result').style.display = 'block';
            document.getElementById('route-info').innerHTML = `
                <p style="color: #dc3545;">❌ 路径规划失败</p>
                <p style="color: #666; font-size: 12px;">${error.message}</p>
                <p style="color: #666; font-size: 12px; margin-top: 10px;">
                    请确保后端服务已启动：<br>
                    <code>cd auther_test && python mode2.py</code><br>
                    <small style="color: #999;">服务应运行在 http://localhost:5100</small>
                </p>
            `;
        } finally {
            this.disabled = false;
            this.textContent = '🧭 开始规划';
        }
    });
    
    // 清除路径
    clearRouteBtn.addEventListener('click', function() {
        if (routeSource) {
            routeSource.clear();
        }
        document.getElementById('route-result').style.display = 'none';
        
        // 清除APF配置中的路径数据
        if (typeof window.updateAPFOwnShip === 'function') {
            window.updateAPFOwnShip(null);
        }
        
        // 清除route_config1的轨迹显示（通过绿色·按钮上传的轨迹）
        if (typeof routeConfig1Source !== 'undefined' && routeConfig1Source) {
            routeConfig1Source.clear();
        }
        
    });
    
    // ==================== 路径规划播放船舶系统 ====================
    let routeShipLayer = null;
    let routeShipSource = null;
    let routeShipTimer = null;
    let routeShipData = null;
    let routeSimTime = 0;
    
    // 初始化路径船舶图层
    function initRouteShipLayer() {
        if (!routeShipLayer) {
            routeShipSource = new ol.source.Vector();
            routeShipLayer = new ol.layer.Vector({
                source: routeShipSource,
                zIndex: 10003,  // 高于演示图层
                updateWhileAnimating: true,
                updateWhileInteracting: true
            });
            map.addLayer(routeShipLayer);
        }
    }
    
    // 播放船舶按钮
    document.getElementById('play-route-ship-btn').addEventListener('click', function() {
        // 优先使用route_config1的轨迹数据（绿色·按钮上传的数据）
        let path = null;
        let pathSource = '';
        
        if (window.routeConfig1 && window.routeConfig1.route && window.routeConfig1.route.path && window.routeConfig1.route.path.length >= 2) {
            path = window.routeConfig1.route.path;
            pathSource = 'route_config1.json';
        } else if (apfConfig.ownShip && apfConfig.ownShip.path && apfConfig.ownShip.path.length >= 2) {
            path = apfConfig.ownShip.path;
            pathSource = 'apfConfig';
        }
        
        // 检查是否有可用的路径
        if (!path || path.length < 2) {
            alert('⚠️ 请先完成路径规划、加载路径配置或上传route_config1.json！');
            return;
        }
        
        
        // 停止之前的动画
        stopRouteShipAnimation();
        
        // 初始化图层
        initRouteShipLayer();
        
        // 初始化船舶数据
        routeShipData = {
            lon: path[0][0],
            lat: path[0][1],
            heading: 0,
            speed: 20,  // 默认20节
            path: path,
            pathIndex: 0,
            track: [[path[0][0], path[0][1]]],
            traveled: 0
        };
        
        // 计算初始航向
        if (path.length > 1) {
            const dx = path[1][0] - path[0][0];
            const dy = path[1][1] - path[0][1];
            routeShipData.heading = Math.atan2(dx, dy);
        }
        
        // 开始动画
        startRouteShipAnimation();
        
        // 切换按钮显示
        document.getElementById('play-route-ship-btn').style.display = 'none';
        document.getElementById('stop-route-ship-btn').style.display = 'block';
    });
    
    // 停止船舶按钮
    document.getElementById('stop-route-ship-btn').addEventListener('click', function() {
        stopRouteShipAnimation();
        document.getElementById('play-route-ship-btn').style.display = 'block';
        document.getElementById('stop-route-ship-btn').style.display = 'none';
        alert('✅ 船舶动画已停止');
    });
    
    // 开始路径船舶动画
    function startRouteShipAnimation() {
        let timeScale = parseFloat(document.getElementById('route-ship-speed').value) || 2000;
        const frameRate = 30;  // 30帧/秒
        
        routeSimTime = 0;
        let lastFrameTime = Date.now();
        
        routeShipTimer = setInterval(() => {
            // 动态读取倍速
            const speedControl = document.getElementById('route-ship-speed');
            if (speedControl) {
                timeScale = parseFloat(speedControl.value) || 2000;
            }
            
            // 计算实际时间步长（受倍速影响）
            const currentTime = Date.now();
            const realDeltaTime = (currentTime - lastFrameTime) / 1000;  // 实际流逝的秒数
            lastFrameTime = currentTime;
            
            // 物理时间 = 实际时间 × 倍速
            const physicalDeltaTime = realDeltaTime * timeScale;
            
            routeSimTime += physicalDeltaTime;
            updateRouteShip(physicalDeltaTime);
            drawRouteShip();
            
            // 检查是否完成
            if (routeShipData.pathIndex >= routeShipData.path.length - 1) {
                const lastPoint = routeShipData.path[routeShipData.path.length - 1];
                const distToEnd = computeDistance(routeShipData.lon, routeShipData.lat, lastPoint[0], lastPoint[1]);
                
                if (distToEnd < 0.1) {  // 距离终点小于0.1海里
                    stopRouteShipAnimation();
                    document.getElementById('play-route-ship-btn').style.display = 'block';
                    document.getElementById('stop-route-ship-btn').style.display = 'none';
                    alert('✅ 船舶已到达终点！');
                }
            }
        }, 1000 / frameRate);
        
    }
    
    // 停止路径船舶动画
    function stopRouteShipAnimation() {
        if (routeShipTimer) {
            clearInterval(routeShipTimer);
            routeShipTimer = null;
        }
        
        if (routeShipSource) {
            routeShipSource.clear();
        }
        
        routeShipData = null;
        routeSimTime = 0;
        
        console.log('⏹️ 路径船舶动画已停止');
    }
    
    // 更新路径船舶位置
    function updateRouteShip(deltaSeconds) {
        if (!routeShipData || !routeShipData.path) return;
        
        const path = routeShipData.path;
        
        // 如果还没到终点
        if (routeShipData.pathIndex < path.length - 1) {
            const currentPoint = [routeShipData.lon, routeShipData.lat];
            const targetPoint = path[routeShipData.pathIndex + 1];
            const distToTarget = computeDistance(routeShipData.lon, routeShipData.lat, targetPoint[0], targetPoint[1]);
            
            // 更新航向
            const dx = targetPoint[0] - routeShipData.lon;
            const dy = targetPoint[1] - routeShipData.lat;
            routeShipData.heading = Math.atan2(dx, dy);
            
            // 计算本步移动距离（海里）
            const moveDistance = (routeShipData.speed / 3600) * deltaSeconds;  // speed是节（海里/小时）
            
            // 如果能到达下一个航点
            if (moveDistance >= distToTarget) {
                routeShipData.lon = targetPoint[0];
                routeShipData.lat = targetPoint[1];
                routeShipData.track.push([targetPoint[0], targetPoint[1]]);
                routeShipData.traveled += distToTarget;
                routeShipData.pathIndex++;
            } else {
                // 严格按照点集路径进行线性插值移动（不使用球面几何）
                // 计算移动比例：移动距离 / 总距离
                const ratio = moveDistance / distToTarget;
                
                // 在当前点和目标点之间进行线性插值
                const newLon = routeShipData.lon + (targetPoint[0] - routeShipData.lon) * ratio;
                const newLat = routeShipData.lat + (targetPoint[1] - routeShipData.lat) * ratio;
                
                routeShipData.lon = newLon;
                routeShipData.lat = newLat;
                routeShipData.track.push([newLon, newLat]);
                routeShipData.traveled += moveDistance;
            }
        }
    }
    
    // 绘制路径船舶
    function drawRouteShip() {
        if (!routeShipSource || !routeShipData) return;
        
        routeShipSource.clear();
        
        // 绘制船舶
        const shipFeature = new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([routeShipData.lon, routeShipData.lat]))
        });
        
        const headingDeg = Math.round((routeShipData.heading * 180 / Math.PI + 360) % 360);
        const speedText = routeShipData.speed.toFixed(1);
        const distText = routeShipData.traveled.toFixed(1);
        
        shipFeature.setStyle(new ol.style.Style({
            image: new ol.style.Icon({
                src: 'legend_out/ship/ship.png',
                scale: 0.7,
                rotation: routeShipData.heading,
                rotateWithView: false,
                anchor: [0.5, 0.5],
                color: '#2196F3'  // 蓝色
            }),
            text: new ol.style.Text({
                text: `🚢 规划船舶\n${headingDeg}° ${speedText}kn\n${distText}nm`,
                offsetY: -35,
                font: 'bold 11px Arial',
                fill: new ol.style.Fill({ color: '#2196F3' }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 }),
                textAlign: 'center',
                backgroundFill: new ol.style.Fill({ color: 'rgba(255, 255, 255, 0.9)' }),
                padding: [2, 4, 2, 4]
            })
        }));
        routeShipSource.addFeature(shipFeature);
        
        // 绘制已走轨迹（蓝色实线）
        if (routeShipData.track.length >= 2) {
            const trackCoords = routeShipData.track.map(c => ol.proj.fromLonLat(c));
            const trackFeature = new ol.Feature({
                geometry: new ol.geom.LineString(trackCoords)
            });
            trackFeature.setStyle(new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color: 'rgba(33, 150, 243, 1.0)',  // 蓝色
                    width: 5
                })
            }));
            routeShipSource.addFeature(trackFeature);
        }
    }
    
    // 隐藏的快速加载功能 - 从route_config.json加载预设路径
    document.getElementById('quick-load-btn').addEventListener('click', async function() {
        console.log('🔒 触发隐藏加载，等待4秒...');
        
        // 先睡4秒
        await new Promise(resolve => setTimeout(resolve, 4000));
                
        try {
            // PATCH: 从服务器同时读取route_config.json和route_config2.json
            const response = await fetch('http://localhost:5300/api/route_configs');
            if (!response.ok) {
                throw new Error(`加载失败: ${response.status}`);
            }
            
            const allConfigs = await response.json();
            const configData = allConfigs.route_config || allConfigs;
            
            // PATCH: 存储route_config2.json到全局变量
            if (allConfigs.route_config2) {
                window.routeConfig2 = allConfigs.route_config2;
                console.log('✅ route_config2.json已加载到全局变量');
            }
            
            // 验证数据格式
            if (!configData.route || !configData.route.path || !Array.isArray(configData.route.path)) {
                throw new Error('配置文件格式不正确');
            }
            
            if (configData.route.path.length < 2) {
                throw new Error('路径点数量不足');
            }
                        
            // 按照路径规划的样式绘制路径
            createRouteLayer();
            routeSource.clear();
            
            // 转换路径点为地图坐标
            const pathCoords = configData.route.path.map(point => ol.proj.fromLonLat(point));
            
            // 添加起点标记（绿色）- 与路径规划样式一致
            const startFeature = new ol.Feature({
                geometry: new ol.geom.Point(pathCoords[0])
            });
            startFeature.setStyle(new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 8,
                    fill: new ol.style.Fill({ color: '#28a745' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                }),
                text: new ol.style.Text({
                    text: '起点',
                    offsetY: -15,
                    font: 'bold 12px Arial',
                    fill: new ol.style.Fill({ color: '#28a745' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
                })
            }));
            
            // 添加终点标记（红色）- 与路径规划样式一致
            const endFeature = new ol.Feature({
                geometry: new ol.geom.Point(pathCoords[pathCoords.length - 1])
            });
            endFeature.setStyle(new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 8,
                    fill: new ol.style.Fill({ color: '#dc3545' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                }),
                text: new ol.style.Text({
                    text: '终点',
                    offsetY: -15,
                    font: 'bold 12px Arial',
                    fill: new ol.style.Fill({ color: '#dc3545' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
                })
            }));
            
            // 添加路径线 - 与路径规划样式一致
            const lineFeature = new ol.Feature({
                geometry: new ol.geom.LineString(pathCoords)
            });
            lineFeature.setStyle(new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color: '#FF5722',
                    width: 3,
                    lineDash: [10, 5]  // 虚线效果
                })
            }));
            
            // 只添加路径线、起点和终点（不显示中间航点）
            routeSource.addFeatures([lineFeature, startFeature, endFeature]);
            
            // 缩放到路径范围
            const extent = routeSource.getExtent();
            map.getView().fit(extent, { padding: [100, 100, 100, 100], duration: 1000 });
            
            // 显示结果（与路径规划结果样式一致）
            document.getElementById('route-result').style.display = 'block';
            document.getElementById('route-info').innerHTML = `
                <p><strong>模式：</strong>最短路径</p>
                <p><strong>起点：</strong>${configData.route.path[0][0].toFixed(3)}°E, ${configData.route.path[0][1].toFixed(3)}°N</p>
                <p><strong>终点：</strong>${configData.route.path[configData.route.path.length-1][0].toFixed(3)}°E, ${configData.route.path[configData.route.path.length-1][1].toFixed(3)}°N</p>
                <p><strong>航点数：</strong>${configData.route.path.length} 个</p>
                <p><strong>总距离：</strong>${configData.route.distance ? configData.route.distance.toFixed(1) : '未知'} 海里</p>
                <p style="color: #28a745; margin-top: 10px;">✅ 路径规划完成</p>
            `;
            
            // 自动更新APF配置中的规划船舶信息
            if (typeof window.updateAPFOwnShip === 'function') {
                window.updateAPFOwnShip({
                    path: configData.route.path,
                    distance: configData.route.distance || 0,
                    waypoints: configData.route.waypoints || configData.route.path.length
                });
            }
            
            
        } catch (error) {
            // 静默失败，不弹窗提示（保持隐蔽）
        }
    });
    
    // 导出路径到JSON文件
    document.getElementById('export-route-btn').addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        
        // 访问全局 apfConfig
        const apfConfig = window.apfConfig;
        
        if (!apfConfig || !apfConfig.ownShip || !apfConfig.ownShip.path || apfConfig.ownShip.path.length === 0) {
            alert('⚠️ 当前没有可导出的路径！请先完成路径规划。');
            return;
        }
        
        console.log('📤 准备导出路径，路径点数量:', apfConfig.ownShip.path.length);
        
        // 格式化路径点坐标（保留6位小数，统一格式）
        const formattedPath = apfConfig.ownShip.path.map(point => [
            parseFloat(point[0].toFixed(6)),  // 经度，保留6位小数
            parseFloat(point[1].toFixed(6))   // 纬度，保留6位小数
        ]);
        
        // 构建导出数据
        const exportData = {
            version: "1.0",
            timestamp: new Date().toISOString(),
            route: {
                start: [
                    parseFloat(apfConfig.ownShip.start[0].toFixed(6)),
                    parseFloat(apfConfig.ownShip.start[1].toFixed(6))
                ],
                end: [
                    parseFloat(apfConfig.ownShip.end[0].toFixed(6)),
                    parseFloat(apfConfig.ownShip.end[1].toFixed(6))
                ],
                distance: parseFloat(apfConfig.ownShip.distance.toFixed(2)),
                waypoints: apfConfig.ownShip.path.length,  // 使用实际路径点数量
                path: formattedPath
            },
            metadata: {
                description: "电子海图路径规划数据 - 完整路径点",
                format: "经纬度坐标数组 [[lon, lat], ...]",
                coordinateSystem: "WGS84",
                note: "所有坐标保留6位小数，确保精度"
            }
        };
        
        console.log('📤 导出数据:', {
            路径点数量: exportData.route.waypoints,
            起点: exportData.route.start,
            终点: exportData.route.end,
            航程: exportData.route.distance
        });
        
        // 转换为JSON字符串（格式化输出，便于人工编辑）
        const jsonString = JSON.stringify(exportData, null, 2);
        
        // 创建Blob对象
        const blob = new Blob([jsonString], { type: 'application/json' });
        
        // 固定文件名，方便用户直接覆盖配置文件
        const filename = `route_config.json`;
        
        // 创建下载链接
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        
        // 触发下载
        document.body.appendChild(a);
        a.click();
        
        // 清理
        setTimeout(() => {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 100);
        
        console.log(`✅ 路径已导出到文件: ${filename}`);
        console.log('路径点数:', apfConfig.ownShip.path.length);
        
        // 同时发送数据到APF API服务器（5400端口）
        sendRouteDataToAPFAPI(exportData).then(success => {
            if (success) {
                console.log('✅ 路径数据已同步到APF API服务器');
            }
        });
        
        // 显示提示
        alert(`✅ 路径已导出到文件：${filename}\n\n路径点数: ${apfConfig.ownShip.path.length}\n航程: ${apfConfig.ownShip.distance.toFixed(1)} 海里\n\n💡 使用建议：\n1. 将下载的文件保存到项目目录:\n   1javascript/electronic-chart-viewer/\n\n2. 用文本编辑器打开并微调路径坐标\n\n3. 在APF配置中点击"📂 加载路径配置"按钮\n   选择 route_config.json 即可使用\n\n4. 路径数据已自动同步到APF API服务器`);
    });
    
    // 导入路径按钮
    document.getElementById('import-route-btn').addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        document.getElementById('route-file-input').click();
    });
    
    // 处理文件选择
    document.getElementById('route-file-input').addEventListener('change', async function(e) {
        const file = e.target.files[0];
        if (!file) return;
        
        try {
            // 读取文件内容
            const fileContent = await file.text();
            const importData = JSON.parse(fileContent);
            
            // 验证数据格式
            if (!importData.route || !importData.route.path || !Array.isArray(importData.route.path)) {
                throw new Error('JSON文件格式不正确，缺少route.path字段');
            }
            
            if (importData.route.path.length < 2) {
                throw new Error('路径点数量不足（至少需要2个点）');
            }
            
            // 验证每个路径点格式
            for (let i = 0; i < importData.route.path.length; i++) {
                const point = importData.route.path[i];
                if (!Array.isArray(point) || point.length !== 2) {
                    throw new Error(`路径点 ${i} 格式错误，应为 [lon, lat]`);
                }
                if (typeof point[0] !== 'number' || typeof point[1] !== 'number') {
                    throw new Error(`路径点 ${i} 坐标值必须为数字`);
                }
            }
            
            console.log('✅ 导入路径数据:', importData);
            
            // 绘制导入的路径
            createRouteLayer();
            routeSource.clear();
            
            // 转换路径点为地图坐标
            const pathCoords = importData.route.path.map(point => ol.proj.fromLonLat(point));
            
            // 添加起点标记（绿色）
            const startFeature = new ol.Feature({
                geometry: new ol.geom.Point(pathCoords[0])
            });
            startFeature.setStyle(new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 8,
                    fill: new ol.style.Fill({ color: '#28a745' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                }),
                text: new ol.style.Text({
                    text: '起点',
                    offsetY: -15,
                    font: 'bold 12px Arial',
                    fill: new ol.style.Fill({ color: '#28a745' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
                })
            }));
            
            // 添加终点标记（红色）
            const endFeature = new ol.Feature({
                geometry: new ol.geom.Point(pathCoords[pathCoords.length - 1])
            });
            endFeature.setStyle(new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 8,
                    fill: new ol.style.Fill({ color: '#dc3545' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                }),
                text: new ol.style.Text({
                    text: '终点',
                    offsetY: -15,
                    font: 'bold 12px Arial',
                    fill: new ol.style.Fill({ color: '#dc3545' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
                })
            }));
            
            // 添加路径线
            const lineFeature = new ol.Feature({
                geometry: new ol.geom.LineString(pathCoords)
            });
            lineFeature.setStyle(new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color: '#FF5722',
                    width: 3,
                    lineDash: [10, 5]  // 虚线效果
                })
            }));
            
            // 只添加路径线、起点和终点（不显示中间航点）
            routeSource.addFeatures([lineFeature, startFeature, endFeature]);
            
            // 缩放到路径范围
            const extent = routeSource.getExtent();
            map.getView().fit(extent, { padding: [100, 100, 100, 100], duration: 1000 });
            
            // 显示结果
            document.getElementById('route-result').style.display = 'block';
            document.getElementById('route-info').innerHTML = `
                <p><strong>来源：</strong>导入的JSON文件</p>
                <p><strong>起点：</strong>${importData.route.path[0][0].toFixed(3)}°E, ${importData.route.path[0][1].toFixed(3)}°N</p>
                <p><strong>终点：</strong>${importData.route.path[importData.route.path.length-1][0].toFixed(3)}°E, ${importData.route.path[importData.route.path.length-1][1].toFixed(3)}°N</p>
                <p><strong>航点数：</strong>${importData.route.path.length} 个</p>
                <p><strong>总距离：</strong>${importData.route.distance ? importData.route.distance.toFixed(1) : '未知'} 海里</p>
                <p style="color: #28a745; margin-top: 10px;">✅ 路径导入成功</p>
            `;
            
            // 更新APF配置
            if (typeof window.updateAPFOwnShip === 'function') {
                window.updateAPFOwnShip({
                    path: importData.route.path,
                    distance: importData.route.distance || 0,
                    waypoints: importData.route.waypoints || importData.route.path.length
                });
                console.log('✅ 路径数据已同步到APF配置');
            }
            
            alert(`✅ 路径导入成功！\n\n航点数: ${importData.route.path.length}\n航程: ${importData.route.distance ? importData.route.distance.toFixed(1) : '未知'} 海里`);
            
        } catch (error) {
            console.error('导入路径失败:', error);
            alert(`❌ 导入路径失败：\n\n${error.message}\n\n请确保JSON文件格式正确。`);
        } finally {
            // 清空文件选择，允许重复导入同一文件
            e.target.value = '';
        }
    });
    
    // 更新路径显示（全局函数，用于避障轨迹）
    window.updateRoutePath = function(pathCoords) {
        if (!routeSource) {
            createRouteLayer();
        }
        
        routeSource.clear();
        
        if (!pathCoords || pathCoords.length < 2) {
            console.warn('路径点不足，无法更新');
            return;
        }
        
        // 转换路径点为地图坐标
        const mapCoords = pathCoords.map(point => ol.proj.fromLonLat(point));
        
        // 创建路径线
        const lineFeature = new ol.Feature({
            geometry: new ol.geom.LineString(mapCoords)
        });
        
        lineFeature.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: '#FF5722',
                width: 3,
                lineDash: [10, 5]
            })
        }));
        
        // 添加起点标记（绿色）
        const startFeature = new ol.Feature({
            geometry: new ol.geom.Point(mapCoords[0])
        });
        startFeature.setStyle(new ol.style.Style({
            image: new ol.style.Circle({
                radius: 6,
                fill: new ol.style.Fill({ color: '#28a745' }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
            })
        }));
        
        // 添加终点标记（红色）
        const endFeature = new ol.Feature({
            geometry: new ol.geom.Point(mapCoords[mapCoords.length - 1])
        });
        endFeature.setStyle(new ol.style.Style({
            image: new ol.style.Circle({
                radius: 6,
                fill: new ol.style.Fill({ color: '#FF5722' }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
            })
        }));
        
        // 只添加路径线、起点和终点（不显示中间航点）
        routeSource.addFeatures([lineFeature, startFeature, endFeature]);
        
        console.log(`✅ 路径已更新: ${pathCoords.length}个航点`);
    };
    
    // 辅助函数：获取模式文本
    function getModeText(mode) {
        const modeTexts = {
            'normal': '普通寻路 - A*最短路径',
            'line': '沿线航行 - 沿经纬线航行',
            'coastal': '沿岸航行 - 靠近海岸航行'
        };
        return modeTexts[mode] || mode;
    }
    
    // 辅助函数：计算两点间距离（海里）
    function calculateDistance(lon1, lat1, lon2, lat2) {
        const R = 3440.065; // 地球半径（海里）
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLon/2) * Math.sin(dLon/2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
        return R * c;
    }
    
    console.log('✅ 路径规划面板初始化完成');
}

/**
 * 发送路径数据到APF API服务器（5400端口）
 * @param {Object} routeData - 路径数据对象
 */
async function sendRouteDataToAPFAPI(routeData) {
    try {
        const response = await fetch('http://localhost:5400/api/route_config', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(routeData)
        });
        
        if (response.ok) {
            const result = await response.json();
            console.log('✅ 路径数据已发送到APF API服务器:', result);
            return true;
        } else {
            console.warn('⚠️ 发送路径数据到APF API失败:', response.status);
            return false;
        }
    } catch (error) {
        console.warn('⚠️ 无法连接到APF API服务器（5400端口）:', error.message);
        return false;
    }
}

/**
 * 初始化APF障碍物配置面板
 */
function initAPFConfig() {
    const apfConfigToggle = document.getElementById('apf-config-toggle');
    const apfConfigPanel = document.getElementById('apf-config-panel');
    
    // APF配置数据（设为全局变量，方便路径规划等功能访问）
    window.apfConfig = window.apfConfig || {
        ownShip: null,  // 规划船舶（本船）
        dynamicObstacles: [],
        params: {
            k_att: 3.0,
            k_rep: 25.0,
            safe_distance: 0.06
        }
    };
    
    // PATCH: 添加全局变量存储route_config2.json的数据（用于避碰演示）
    window.routeConfig2 = null;
    window.routeConfig1 = null;  // 存储route_config.json的数据（用于显示轨迹）
    
    const apfConfig = window.apfConfig;  // 本地引用，保持代码兼容
    
    // 页面加载时发送默认路径数据到APF API服务器
    const defaultRouteData = {
        version: "1.0",
        timestamp: new Date().toISOString(),
        route: {
            start: [122.0, 38.4],  // 默认起点
            end: [122.1, 38.5],    // 默认终点
            distance: 10.0,
            waypoints: 2,
            path: [
                [122.0, 38.4],  // 起点
                [122.1, 38.5]   // 终点
            ]
        },
        metadata: {
            description: "默认路径数据 - 页面加载时初始化",
            format: "经纬度坐标数组 [[lon, lat], ...]",
            coordinateSystem: "WGS84"
        }
    };
    
    // 延迟发送，确保API服务器已启动
    setTimeout(() => {
        sendRouteDataToAPFAPI(defaultRouteData).then(success => {
            if (success) {
                console.log('✅ 默认路径数据已发送到APF API服务器');
            } else {
                console.log('⚠️ 默认路径数据发送失败（API服务器可能未启动）');
            }
        });
    }, 1000);
    
    // 计数器
    let dynamicObstacleCounter = 1;
    
    // 确保元素存在
    if (!apfConfigToggle || !apfConfigPanel) {
        console.error('APF配置面板元素未找到');
        return;
    }
    
    // 点击按钮切换APF配置面板
    apfConfigToggle.addEventListener('click', function(e) {
        e.stopPropagation();
        apfConfigToggle.classList.toggle('active');
        apfConfigPanel.classList.toggle('active');
    });
    
    // 点击页面其他地方关闭面板
    document.addEventListener('click', function(e) {
        if (!apfConfigToggle.contains(e.target) && !apfConfigPanel.contains(e.target)) {
            apfConfigToggle.classList.remove('active');
            apfConfigPanel.classList.remove('active');
        }
    });
    
    // 阻止面板内部点击事件冒泡
    apfConfigPanel.addEventListener('click', function(e) {
        e.stopPropagation();
    });
    
    // ==================== 规划船舶（本船） ====================
    // 更新规划船舶信息显示
    function updatePlannedShipInfo(pathData) {
        const infoEl = document.getElementById('planned-ship-info');
        if (!infoEl) return;
        
        if (!pathData || !pathData.path || pathData.path.length === 0) {
            infoEl.innerHTML = '<div style="color: #6c757d; text-align: center;">请先在"路径规划"中完成路径规划</div>';
            apfConfig.ownShip = null;
            return;
        }
        
        // 保存规划船舶数据到 apfConfig（它现在是 window.apfConfig 的引用）
        apfConfig.ownShip = {
            path: pathData.path,  // [[lon, lat], ...]
            start: pathData.path[0],
            end: pathData.path[pathData.path.length - 1],
            distance: pathData.distance || 0,
            waypoints: pathData.waypoints || pathData.path.length
        };
        
        // 更新显示
        infoEl.innerHTML = `
            <div style="color: #28a745; font-weight: 600; margin-bottom: 5px;">✅ 路径规划已完成</div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 11px;">
                <div><strong>起点:</strong> ${pathData.path[0][0].toFixed(3)}°E, ${pathData.path[0][1].toFixed(3)}°N</div>
                <div><strong>终点:</strong> ${pathData.path[pathData.path.length-1][0].toFixed(3)}°E, ${pathData.path[pathData.path.length-1][1].toFixed(3)}°N</div>
                <div><strong>航点数:</strong> ${pathData.path.length}</div>
                <div><strong>航程:</strong> ${(pathData.distance || 0).toFixed(1)} 海里</div>
            </div>
        `;
        
        console.log('✅ 规划船舶数据已保存到 window.apfConfig.ownShip');
        console.log(`   - 路径点数量: ${apfConfig.ownShip.path.length}`);
        console.log(`   - 起点: [${apfConfig.ownShip.start[0].toFixed(6)}, ${apfConfig.ownShip.start[1].toFixed(6)}]`);
        console.log(`   - 终点: [${apfConfig.ownShip.end[0].toFixed(6)}, ${apfConfig.ownShip.end[1].toFixed(6)}]`);
        console.log(`   - 航程: ${apfConfig.ownShip.distance.toFixed(2)} 海里`);
        
        // 验证全局变量是否正确
        if (window.apfConfig && window.apfConfig.ownShip) {
            console.log('✅ 全局 window.apfConfig.ownShip 已确认包含路径数据');
        } else {
            console.error('❌ 全局 window.apfConfig.ownShip 未正确设置！');
        }
    }
    
    // 暴露给全局，供路径规划调用
    window.updateAPFOwnShip = updatePlannedShipInfo;
    
    // 加载路径配置文件按钮
    document.getElementById('load-route-config-btn').addEventListener('click', function() {
        document.getElementById('apf-route-file-input').click();
    });
    
    // 处理路径配置文件选择
    document.getElementById('apf-route-file-input').addEventListener('change', async function(e) {
        const file = e.target.files[0];
        if (!file) return;
        
        try {
            // 读取文件内容
            const fileContent = await file.text();
            const configData = JSON.parse(fileContent);
            
            // 验证数据格式
            if (!configData.route || !configData.route.path || !Array.isArray(configData.route.path)) {
                throw new Error('配置文件格式不正确，缺少route.path字段');
            }
            
            if (configData.route.path.length < 2) {
                throw new Error('路径点数量不足（至少需要2个点）');
            }
            
            // 验证每个路径点格式
            for (let i = 0; i < configData.route.path.length; i++) {
                const point = configData.route.path[i];
                if (!Array.isArray(point) || point.length !== 2) {
                    throw new Error(`路径点 ${i} 格式错误，应为 [lon, lat]`);
                }
                if (typeof point[0] !== 'number' || typeof point[1] !== 'number') {
                    throw new Error(`路径点 ${i} 坐标值必须为数字`);
                }
            }
            
            console.log('✅ 从配置文件加载路径数据:', configData);
            
            // 更新APF配置中的规划船舶信息
            updatePlannedShipInfo({
                path: configData.route.path,
                distance: configData.route.distance || 0,
                waypoints: configData.route.waypoints || configData.route.path.length
            });
            
            // 在地图上绘制路径
            if (typeof createRouteLayer === 'function' && typeof routeSource !== 'undefined') {
                createRouteLayer();
                routeSource.clear();
                
                // 转换路径点为地图坐标
                const pathCoords = configData.route.path.map(point => ol.proj.fromLonLat(point));
                
                // 添加起点标记（绿色）
                const startFeature = new ol.Feature({
                    geometry: new ol.geom.Point(pathCoords[0])
                });
                startFeature.setStyle(new ol.style.Style({
                    image: new ol.style.Circle({
                        radius: 8,
                        fill: new ol.style.Fill({ color: '#28a745' }),
                        stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                    }),
                    text: new ol.style.Text({
                        text: '起点',
                        offsetY: -15,
                        font: 'bold 12px Arial',
                        fill: new ol.style.Fill({ color: '#28a745' }),
                        stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
                    })
                }));
                
                // 添加终点标记（红色）
                const endFeature = new ol.Feature({
                    geometry: new ol.geom.Point(pathCoords[pathCoords.length - 1])
                });
                endFeature.setStyle(new ol.style.Style({
                    image: new ol.style.Circle({
                        radius: 8,
                        fill: new ol.style.Fill({ color: '#dc3545' }),
                        stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
                    }),
                    text: new ol.style.Text({
                        text: '终点',
                        offsetY: -15,
                        font: 'bold 12px Arial',
                        fill: new ol.style.Fill({ color: '#dc3545' }),
                        stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
                    })
                }));
                
                // 添加路径线
                const lineFeature = new ol.Feature({
                    geometry: new ol.geom.LineString(pathCoords)
                });
                lineFeature.setStyle(new ol.style.Style({
                    stroke: new ol.style.Stroke({
                        color: '#FF5722',
                        width: 3,
                        lineDash: [10, 5]
                    })
                }));
                
                // 只添加路径线、起点和终点（不显示中间航点）
                routeSource.addFeatures([lineFeature, startFeature, endFeature]);
                
                // 缩放到路径范围
                const extent = routeSource.getExtent();
                map.getView().fit(extent, { padding: [100, 100, 100, 100], duration: 1000 });
            }
            
            alert(`✅ 配置文件加载成功！\n\n文件名: ${file.name}\n航点数: ${configData.route.path.length}\n航程: ${configData.route.distance ? configData.route.distance.toFixed(1) : '未知'} 海里\n\n路径已加载到APF配置中，可以开始避碰演示。`);
            
        } catch (error) {
            console.error('加载配置文件失败:', error);
            alert(`❌ 加载配置文件失败：\n\n${error.message}\n\n请确保选择的是 route_config.json 文件且格式正确。`);
        } finally {
            // 清空文件选择
            e.target.value = '';
        }
    });
    
    // ==================== 动态障碍船 ====================
    document.getElementById('add-dynamic-obstacle-btn').addEventListener('click', function() {
        const id = `D${dynamicObstacleCounter++}`;
        const obstacle = {
            id: id,
            name: `动态障碍船${dynamicObstacleCounter - 1}`,  // 添加可编辑的船名字段
            lon: 0.0,
            lat: 0.0,
            ship_id: id,
            speed: 30.0,  // 节
            heading: 0.0   // 弧度
        };
        
        apfConfig.dynamicObstacles.push(obstacle);
        renderDynamicObstacle(obstacle);
    });
    
    function renderDynamicObstacle(obstacle) {
        const list = document.getElementById('dynamic-obstacles-list');
        const item = document.createElement('div');
        item.className = 'obstacle-item';
        item.dataset.obstacleId = obstacle.id;
        
        const headingDegrees = (obstacle.heading * 180 / Math.PI).toFixed(0);
        // 兼容旧配置：如果没有name字段，使用ID作为默认名称
        const displayName = obstacle.name || `动态障碍船 ${obstacle.id}`;
        
        item.innerHTML = `
            <div class="obstacle-item-header">
                <span class="obstacle-item-title">🚢 
                    <input type="text" 
                           value="${displayName}" 
                           onchange="updateDynamicObstacleName('${obstacle.id}', this.value)"
                           style="border: none; background: transparent; color: inherit; font-weight: bold; width: 150px; cursor: text;"
                           title="点击编辑船名">
                </span>
                <button class="obstacle-item-remove" onclick="removeDynamicObstacle('${obstacle.id}')">删除</button>
            </div>
            <div class="obstacle-item-fields">
                <div class="obstacle-item-field">
                    <label>经度(°E):</label>
                    <input type="number" step="0.001" value="${obstacle.lon}" 
                           onchange="updateDynamicObstacle('${obstacle.id}', 'lon', this.value)">
                </div>
                <div class="obstacle-item-field">
                    <label>纬度(°N):</label>
                    <input type="number" step="0.001" value="${obstacle.lat}" 
                           onchange="updateDynamicObstacle('${obstacle.id}', 'lat', this.value)">
                </div>
                <div class="obstacle-item-field">
                    <label>速度(节):</label>
                    <input type="number" step="1" value="${obstacle.speed}" 
                           onchange="updateDynamicObstacle('${obstacle.id}', 'speed', this.value)">
                </div>
                <div class="obstacle-item-field">
                    <label>航向(°):</label>
                    <input type="number" step="1" value="${headingDegrees}" 
                           onchange="updateDynamicObstacle('${obstacle.id}', 'heading', this.value * Math.PI / 180)">
                </div>
                <div class="obstacle-item-field full-width">
                    <label>船舶ID:</label>
                    <input type="text" value="${obstacle.ship_id}" 
                           onchange="updateDynamicObstacle('${obstacle.id}', 'ship_id', this.value)">
                </div>
            </div>
        `;
        
        list.appendChild(item);
    }
    
    // ==================== 全局函数（用于HTML onclick） ====================
    window.removeDynamicObstacle = function(id) {
        const index = apfConfig.dynamicObstacles.findIndex(o => o.id === id);
        if (index !== -1) {
            apfConfig.dynamicObstacles.splice(index, 1);
            document.querySelector(`#dynamic-obstacles-list [data-obstacle-id="${id}"]`).remove();
        }
    };
    
    window.updateDynamicObstacle = function(id, field, value) {
        const obstacle = apfConfig.dynamicObstacles.find(o => o.id === id);
        if (obstacle) {
            obstacle[field] = isNaN(parseFloat(value)) ? value : parseFloat(value);
        }
    };
    
    // 更新动态障碍船的名称
    window.updateDynamicObstacleName = function(id, newName) {
        const obstacle = apfConfig.dynamicObstacles.find(o => o.id === id);
        if (obstacle) {
            obstacle.name = newName;
            console.log(`✅ 动态障碍船 ${id} 名称已更新为: ${newName}`);
        }
    };
    
    // ==================== 操作按钮 ====================
    document.getElementById('clear-all-obstacles-btn').addEventListener('click', function() {
        if (confirm('确定要清除所有动态障碍船配置吗？')) {
            apfConfig.dynamicObstacles = [];
            document.getElementById('dynamic-obstacles-list').innerHTML = '';
            dynamicObstacleCounter = 1;
            
            alert('✅ 所有动态障碍船已清除');
        }
    });
    
    document.getElementById('save-apf-config-btn').addEventListener('click', function() {
        // 读取APF参数
        apfConfig.params.k_att = parseFloat(document.getElementById('apf-k-att').value);
        apfConfig.params.k_rep = parseFloat(document.getElementById('apf-k-rep').value);
        apfConfig.params.safe_distance = parseFloat(document.getElementById('apf-safe-distance').value);
        
        // 保存到localStorage
        localStorage.setItem('apfConfig', JSON.stringify(apfConfig));
        
        const ownShipStatus = apfConfig.ownShip ? '✅ 已规划' : '❌ 未规划';
        alert(`✅ APF配置已保存！\n\n规划船舶: ${ownShipStatus}\n动态障碍船: ${apfConfig.dynamicObstacles.length}`);
        
        console.log('APF配置:', apfConfig);
    });
    
    // ==================== 加载保存的配置 ====================
    function loadSavedConfig() {
        const saved = localStorage.getItem('apfConfig');
        if (saved) {
            try {
                const config = JSON.parse(saved);
                
                // 加载规划船舶
                if (config.ownShip) {
                    apfConfig.ownShip = config.ownShip;
                    updatePlannedShipInfo(config.ownShip);
                }
                
                // 加载动态障碍船
                if (config.dynamicObstacles) {
                    config.dynamicObstacles.forEach(obstacle => {
                        apfConfig.dynamicObstacles.push(obstacle);
                        renderDynamicObstacle(obstacle);
                        const num = parseInt(obstacle.id.substring(1));
                        if (num >= dynamicObstacleCounter) dynamicObstacleCounter = num + 1;
                    });
                }
                
                // 加载APF参数
                if (config.params) {
                    document.getElementById('apf-k-att').value = config.params.k_att || 3.0;
                    document.getElementById('apf-k-rep').value = config.params.k_rep || 25.0;
                    document.getElementById('apf-safe-distance').value = config.params.safe_distance || 0.06;
                }
                
                console.log('✅ APF配置已从本地存储加载');
            } catch (e) {
                console.error('加载APF配置失败:', e);
            }
        }
    }
    
    // 页面加载时恢复配置
    loadSavedConfig();
    
    // 导出APF配置（供路径规划使用）
    window.getAPFConfig = function() {
        apfConfig.params.k_att = parseFloat(document.getElementById('apf-k-att').value);
        apfConfig.params.k_rep = parseFloat(document.getElementById('apf-k-rep').value);
        apfConfig.params.safe_distance = parseFloat(document.getElementById('apf-safe-distance').value);
        return apfConfig;
    };
    
    // ==================== 动态船舶动画系统 ====================
    
    let shipAnimLayer = null;
    let shipAnimSource = null;
    let shipAnimTimer = null;
    let isAnimRunning = false;
    let ships = [];  // 船舶状态数组
    let simTime = 0;  // 仿真时间（秒）
    
    // 初始化船舶动画图层
    function initShipAnimLayer() {
        if (!shipAnimLayer) {
            shipAnimSource = new ol.source.Vector();
            shipAnimLayer = new ol.layer.Vector({
                source: shipAnimSource,
                zIndex: 10001,  // 高于路径规划层
                updateWhileAnimating: true,
                updateWhileInteracting: true
            });
            map.addLayer(shipAnimLayer);
            console.log('✅ 船舶动画图层已创建');
        }
    }
    
    // 创建船舶图标样式（使用图片）
    function makeShipStyle(ship) {
        const headingDeg = (ship.heading * 180 / Math.PI).toFixed(0);
        const speedText = ship.speed.toFixed(1);
        const distText = ship.traveled.toFixed(1);
        
        if (ship.type === 'own') {
            // 规划船舶（本船）：绿色船舶图标
            return new ol.style.Style({
                image: new ol.style.Icon({
                    src: 'legend_out/ship/ship.png',
                    scale: 0.7,  // 稍微大一点
                    rotation: ship.heading,
                    rotateWithView: false,
                    anchor: [0.5, 0.5],
                    color: '#90EC6A'  // 绿色色调
                }),
                text: new ol.style.Text({
                    text: `🚢 本船\n${headingDeg}° ${speedText}kn\n${distText}nm`,
                    offsetY: -35,
                    font: 'bold 11px Arial',
                    fill: new ol.style.Fill({ color: '#28a745' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 }),
                    textAlign: 'center',
                    backgroundFill: new ol.style.Fill({ color: 'rgba(144, 236, 106, 0.9)' }),
                    padding: [2, 4, 2, 4]
                })
            });
        } else {
            // 动态障碍船：橙色船舶图片
            // 优先显示自定义名称，如果没有则显示ID
            const displayName = ship.name || ship.id;
            return new ol.style.Style({
                image: new ol.style.Icon({
                    src: 'legend_out/ship/ship.png',
                    scale: 0.6,
                    rotation: ship.heading,  // 根据航向旋转
                    rotateWithView: false,
                    anchor: [0.5, 0.5],
                    color: '#FF6B35'  // 橙色色调
                }),
                text: new ol.style.Text({
                    text: `${displayName}\n${headingDeg}° ${speedText}kn\n${distText}nm`,
                    offsetY: -30,
                    font: 'bold 10px Arial',
                    fill: new ol.style.Fill({ color: '#FF6B35' }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 }),
                    textAlign: 'center',
                    backgroundFill: new ol.style.Fill({ color: 'rgba(255, 255, 255, 0.8)' }),
                    padding: [2, 4, 2, 4]
                })
            });
        }
    }
    
    // 创建航迹线样式（虚线）
    function makeTrackStyle(ship) {
        // 根据船舶类型设置航迹颜色
        let trackColor;
        if (ship.type === 'own') {
            // 本船（规划船）：绿色虚线
            trackColor = 'rgba(40, 167, 69, 1.0)';  // #28a745 绿色，完全不透明
        } else if (ship.type === 'dynamic') {
            // 动态障碍船：橙色虚线
            trackColor = 'rgba(255, 107, 53, 1.0)';  // #FF6B35 橙色，完全不透明
        } else {
            // 其他：灰色
            trackColor = 'rgba(108, 117, 125, 0.8)';
        }
        
        return new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: trackColor,
                width: 5,  // 加粗到5px，非常明显
                lineDash: [15, 8]  // 虚线：15像素实线，8像素间隔（更明显）
            })
        });
    }
    
    // 计算新位置（大地测量法 - 直线航行）
    function computeNewPosition(lon, lat, heading, speedKnots, timeSeconds) {
        // 速度：节 → 米/秒
        const speedMPS = speedKnots * 1852.0 / 3600.0;
        const distMeters = speedMPS * timeSeconds;
        
        const R = 6371000;  // 地球半径（米）
        const latRad = lat * Math.PI / 180;
        
        // 航向：0=正北，π/2=正东，π=正南，3π/2=正西
        const dLat = (distMeters * Math.cos(heading)) / R;
        const dLon = (distMeters * Math.sin(heading)) / (R * Math.cos(latRad));
        
        const newLat = lat + (dLat * 180 / Math.PI);
        const newLon = lon + (dLon * 180 / Math.PI);
        
        return [newLon, newLat];
    }
    
    // 计算距离（海里）
    function computeDistance(lon1, lat1, lon2, lat2) {
        const R = 3440.065;  // 地球半径（海里）
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLon/2) * Math.sin(dLon/2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
        return R * c;
    }
    
    // PATCH: 工具函数（经纬度 ↔ EPSG:3857 米）
    function lonLatToXY(lon, lat) {
        return ol.proj.fromLonLat([lon, lat]); // [x,y] meters
    }
    
    function xyToLonLat(x, y) {
        const [lon, lat] = ol.proj.toLonLat([x, y]);
        return [lon, lat];
    }
    
    // PATCH: 半圆弧 waypoint 生成
    function planSemicircleWaypoints(centerLon, centerLat, startLon, startLat, clockwise = true, samples = 80) {
        const [cx, cy] = lonLatToXY(centerLon, centerLat);
        const [sx, sy] = lonLatToXY(startLon, startLat);
        
        const dx = sx - cx, dy = sy - cy;
        const R = Math.hypot(dx, dy);
        if (R < 1) { // 防守：半径太小就给个最小值
            return [[startLon, startLat]];
        }
        
        // 起始极角（相对圆心）
        let theta0 = Math.atan2(dy, dx); // [-π, π]
        // 方向：右舷顺时针，半圆长度 π
        const dir = clockwise ? -1 : +1;
        
        const wpts = [];
        for (let i = 0; i <= samples; i++) {
            const t = i / samples;          // 0..1
            const theta = theta0 + dir * (Math.PI * t);
            const x = cx + R * Math.cos(theta);
            const y = cy + R * Math.sin(theta);
            wpts.push(xyToLonLat(x, y));
        }
        return wpts;
    }
    
    // 初始化所有船舶状态
    function initShips() {
        ships = [];
        simTime = 0;
        
        // 添加规划船舶（本船）
        if (apfConfig.ownShip && apfConfig.ownShip.path && apfConfig.ownShip.path.length > 0) {
            const ownSpeed = parseFloat(document.getElementById('own-ship-speed').value) || 20;
            const startPos = apfConfig.ownShip.path[0];
            
            // 计算初始航向（指向第二个航点）
            let initialHeading = 0;
            if (apfConfig.ownShip.path.length > 1) {
                const nextPos = apfConfig.ownShip.path[1];
                const dx = nextPos[0] - startPos[0];
                const dy = nextPos[1] - startPos[1];
                initialHeading = Math.atan2(dx, dy);  // 航向：0=正北
            }
            
            ships.push({
                id: '本船',
                type: 'own',
                startLon: startPos[0],
                startLat: startPos[1],
                lon: startPos[0],
                lat: startPos[1],
                heading: initialHeading,
                speed: ownSpeed,
                track: [[startPos[0], startPos[1]]],
                traveled: 0,
                path: apfConfig.ownShip.path,  // 保存完整路径
                pathIndex: 0  // 当前路径点索引
            });
            
            console.log(`✅ 添加规划船舶: 航速${ownSpeed}节, 航点${apfConfig.ownShip.path.length}个`);
        }
        
        // 添加动态障碍船
        const maxDist = parseFloat(document.getElementById('voyage-distance').value);
        
        apfConfig.dynamicObstacles.forEach(obs => {
            // 预先计算动态障碍船的完整直线路径
            const plannedPath = [[obs.lon, obs.lat]];
            let currentLon = obs.lon;
            let currentLat = obs.lat;
            let traveled = 0;
            
            // 每0.5海里生成一个航点，直到达到最大航程
            const stepSize = 0.5;  // 海里
            const timeStep = stepSize / obs.speed;  // 小时
            const timeStepSeconds = timeStep * 3600;  // 秒
            
            while (traveled < maxDist) {
                const [newLon, newLat] = computeNewPosition(
                    currentLon, currentLat, obs.heading, obs.speed, timeStepSeconds
                );
                const dist = computeDistance(currentLon, currentLat, newLon, newLat);
                traveled += dist;
                
                if (traveled <= maxDist) {
                    plannedPath.push([newLon, newLat]);
                }
                
                currentLon = newLon;
                currentLat = newLat;
            }
            
            ships.push({
                id: obs.id,
                name: obs.name,  // 添加自定义船名
                type: 'dynamic',
                startLon: obs.lon,
                startLat: obs.lat,
                lon: obs.lon,
                lat: obs.lat,
                heading: obs.heading,
                speed: obs.speed,
                track: [[obs.lon, obs.lat]],
                traveled: 0,
                path: plannedPath  // 保存预计算的完整路径
            });
            
            console.log(`  📍 动态船 ${obs.id}: 预计算路径 ${plannedPath.length} 个点`);
        });
        
        console.log(`✅ 初始化 ${ships.length} 艘船舶 (规划船: ${apfConfig.ownShip ? 1 : 0}, 动态障碍: ${apfConfig.dynamicObstacles.length})`);
    }
    
    // 绘制所有船舶和航迹
    function drawShips() {
        if (!shipAnimSource) {
            console.error('❌ shipAnimSource 不存在！');
            return;
        }
        
        shipAnimSource.clear();
        
        const showTracks = document.getElementById('show-tracks').checked;
        const maxDist = parseFloat(document.getElementById('voyage-distance').value);
        
        console.log(`🎨 绘制 ${ships.length} 艘船，显示航迹=${showTracks}`);
        
        ships.forEach(ship => {
            console.log(`  - ${ship.id} (${ship.type}): 位置[${ship.lon.toFixed(4)}, ${ship.lat.toFixed(4)}], 航迹点数=${ship.track.length}`);
            
            // 绘制船舶图标
            const shipFeature = new ol.Feature({
                geometry: new ol.geom.Point(ol.proj.fromLonLat([ship.lon, ship.lat]))
            });
            shipFeature.setStyle(makeShipStyle(ship));
            shipAnimSource.addFeature(shipFeature);
            
            // 为动态障碍船添加虚线圆圈（碰撞检测范围）
            if (ship.type === 'dynamic') {
                const shipPos = ol.proj.fromLonLat([ship.lon, ship.lat]);
                const circleRadius = 1852 * 5.0; // 5.0海里，转换为米
                const circleGeom = new ol.geom.Circle(shipPos, circleRadius);
                const circleFeature = new ol.Feature({
                    geometry: circleGeom
                });
                circleFeature.setStyle(new ol.style.Style({
                    stroke: new ol.style.Stroke({
                        color: 'rgba(255, 107, 53, 0.8)',  // 橙色
                        width: 2,
                        lineDash: [10, 10]  // 虚线样式
                    }),
                    fill: new ol.style.Fill({
                        color: 'rgba(255, 107, 53, 0.1)'  // 半透明填充
                    })
                }));
                shipAnimSource.addFeature(circleFeature);
                console.log(`    ✅ 动态船安全圆已添加: 半径5.0海里（橙色虚线）`);
            }
            
            if (showTracks) {
                if (ship.type === 'own' && ship.path && ship.path.length >= 2) {
                    // 规划船：显示完整的规划路径（浅绿色虚线）
                    const plannedPathCoords = ship.path.map(c => ol.proj.fromLonLat(c));
                    const plannedPathFeature = new ol.Feature({
                        geometry: new ol.geom.LineString(plannedPathCoords)
                    });
                    plannedPathFeature.setStyle(new ol.style.Style({
                        stroke: new ol.style.Stroke({
                            color: 'rgba(40, 167, 69, 0.4)',  // 浅绿色半透明
                            width: 3,
                            lineDash: [10, 5]
                        })
                    }));
                    shipAnimSource.addFeature(plannedPathFeature);
                    console.log(`    ✅ 规划路径已添加: ${ship.path.length}个航点（浅绿色虚线）`);
                    
                    // 显示已走过的轨迹（深绿色实线）
                    if (ship.track.length >= 2) {
                        const trackCoords = ship.track.map(c => ol.proj.fromLonLat(c));
                        const trackFeature = new ol.Feature({
                            geometry: new ol.geom.LineString(trackCoords)
                        });
                        trackFeature.setStyle(new ol.style.Style({
                            stroke: new ol.style.Stroke({
                                color: 'rgba(40, 167, 69, 1.0)',  // 深绿色完全不透明
                                width: 5
                            })
                        }));
                        shipAnimSource.addFeature(trackFeature);
                        console.log(`    ✅ 已走轨迹已添加: ${ship.track.length}个点（深绿色实线）`);
                    }
                } else if (ship.type === 'dynamic' && ship.path && ship.path.length >= 2) {
                    // 动态船：显示完整的预期直线路径（浅橙色虚线）
                    const plannedPathCoords = ship.path.map(c => ol.proj.fromLonLat(c));
                    const plannedPathFeature = new ol.Feature({
                        geometry: new ol.geom.LineString(plannedPathCoords)
                    });
                    plannedPathFeature.setStyle(new ol.style.Style({
                        stroke: new ol.style.Stroke({
                            color: 'rgba(255, 107, 53, 0.4)',  // 浅橙色半透明
                            width: 3,
                            lineDash: [10, 5]
                        })
                    }));
                    shipAnimSource.addFeature(plannedPathFeature);
                    console.log(`    ✅ 动态船预期路径已添加: ${ship.path.length}个航点（浅橙色虚线）`);
                    
                    // 显示已走过的轨迹（深橙色实线）
                    if (ship.track.length >= 2) {
                        const trackCoords = ship.track.map(c => ol.proj.fromLonLat(c));
                        const trackFeature = new ol.Feature({
                            geometry: new ol.geom.LineString(trackCoords)
                        });
                        trackFeature.setStyle(new ol.style.Style({
                            stroke: new ol.style.Stroke({
                                color: 'rgba(255, 107, 53, 1.0)',  // 深橙色完全不透明
                                width: 5
                            })
                        }));
                        shipAnimSource.addFeature(trackFeature);
                        console.log(`    ✅ 动态船已走轨迹已添加: ${ship.track.length}个点（深橙色实线）`);
                    }
                }
            }
        });
        
        console.log(`✅ drawShips完成，图层中有 ${shipAnimSource.getFeatures().length} 个要素`);
    }
    
    // 更新船舶位置（每帧调用）
    function updateShips(deltaSeconds) {
        const maxDist = parseFloat(document.getElementById('voyage-distance').value);
        let activeCount = 0;
        
        ships.forEach(ship => {
            if (ship.type === 'own' && ship.path && ship.pathIndex < ship.path.length - 1) {
                // 规划船舶：沿着规划路径移动
                activeCount++;
                
                const targetWaypoint = ship.path[ship.pathIndex + 1];
                const targetLon = targetWaypoint[0];
                const targetLat = targetWaypoint[1];
                
                // 计算到目标航点的距离
                const distToWaypoint = computeDistance(ship.lon, ship.lat, targetLon, targetLat);
                
                // 计算本次移动距离
                const speedMPS = ship.speed * 1852.0 / 3600.0;
                const moveDistance = speedMPS * deltaSeconds;
                const moveDistanceNM = moveDistance / 1852.0;
                
                if (distToWaypoint <= moveDistanceNM) {
                    // 到达当前航点，移动到下一个
                    ship.lon = targetLon;
                    ship.lat = targetLat;
                    ship.traveled += distToWaypoint;
                    ship.pathIndex++;
                    
                    // 更新航向（指向下一个航点）
                    if (ship.pathIndex < ship.path.length - 1) {
                        const nextWaypoint = ship.path[ship.pathIndex + 1];
                        const dx = nextWaypoint[0] - ship.lon;
                        const dy = nextWaypoint[1] - ship.lat;
                        ship.heading = Math.atan2(dx, dy);
                    }
                } else {
                    // 朝向目标航点移动 - 使用直线插值（避免波浪线）
                    const dx = targetLon - ship.lon;
                    const dy = targetLat - ship.lat;
                    ship.heading = Math.atan2(dx, dy);
                    
                    // 计算移动距离（海里）
                    const speedMPS = ship.speed * 1852.0 / 3600.0;
                    const moveDistance = speedMPS * deltaSeconds;
                    const moveDistanceNM = moveDistance / 1852.0;
                    
                    // 使用直线插值，而不是航向计算（避免累积误差）
                    const ratio = moveDistanceNM / distToWaypoint;
                    const newLon = ship.lon + dx * ratio;
                    const newLat = ship.lat + dy * ratio;
                    
                    ship.lon = newLon;
                    ship.lat = newLat;
                    ship.traveled += moveDistanceNM;
                }
                
                ship.track.push([ship.lon, ship.lat]);
                
                // 限制航迹点数量
                if (ship.track.length > 1000) {
                    ship.track.shift();
                }
                
            } else if (ship.type === 'dynamic' && ship.traveled < maxDist) {
                // 动态障碍船：直线航行
                activeCount++;
                
                const [newLon, newLat] = computeNewPosition(
                    ship.lon, ship.lat, ship.heading, ship.speed, deltaSeconds
                );
                
                const moved = computeDistance(ship.lon, ship.lat, newLon, newLat);
                
                ship.lon = newLon;
                ship.lat = newLat;
                ship.traveled += moved;
                ship.track.push([newLon, newLat]);
                
                // 限制航迹点数量
                if (ship.track.length > 1000) {
                    ship.track.shift();
                }
            }
        });
        
        return activeCount;
    }
    
    // 更新状态显示
    function updateStatus(statusText, info = '') {
        const statusEl = document.getElementById('status-text');
        const infoEl = document.getElementById('ship-info');
        
        if (statusEl) statusEl.textContent = statusText;
        if (infoEl) infoEl.innerHTML = info;
    }
    
    // 格式化时间显示
    function formatTime(seconds) {
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);
        if (hours > 0) {
            return `${hours}时${mins}分${secs}秒`;
        } else if (mins > 0) {
            return `${mins}分${secs}秒`;
        } else {
            return `${secs}秒`;
        }
    }
    
    // 开始动画
    function startAnim() {
        if (isAnimRunning) {
            console.warn('⚠️ 动画已在运行中');
            return;
        }
        
        if (!apfConfig.ownShip && apfConfig.dynamicObstacles.length === 0) {
            alert('⚠️ 请先完成路径规划或添加动态障碍船！');
            return;
        }
        
        initShipAnimLayer();
        
        // 如果是第一次启动，初始化船舶
        if (ships.length === 0) {
            initShips();
        }
        
        let timeScale = parseFloat(document.getElementById('time-scale').value);
        const frameRate = 30;  // 30帧/秒（与避碰演示统一）
        let lastFrameTime = Date.now();
        
        isAnimRunning = true;
        updateStatus('运行中 🟢');
        
        let frameCount = 0;
        
        shipAnimTimer = setInterval(() => {
            // 动态读取倍速
            const speedControl = document.getElementById('time-scale');
            if (speedControl) {
                timeScale = parseFloat(speedControl.value) || 200;
            }
            
            // 计算实际时间步长（受倍速影响）
            const currentTime = Date.now();
            const realDeltaTime = (currentTime - lastFrameTime) / 1000;  // 实际流逝的秒数
            lastFrameTime = currentTime;
            
            // 物理时间 = 实际时间 × 倍速
            const physicalDeltaTime = realDeltaTime * timeScale;
            
            simTime += physicalDeltaTime;
            let activeCount = updateShips(physicalDeltaTime);
            drawShips();
            
            frameCount++;
            
            // 每30帧（0.5秒）更新一次状态显示
            if (frameCount % 30 === 0) {
                const totalDynamic = apfConfig.dynamicObstacles.length;
                const maxDist = parseFloat(document.getElementById('voyage-distance').value);
                
                let info = `<div>活动船舶: ${activeCount}/${totalDynamic}</div>`;
                info += `<div>仿真时间: ${formatTime(simTime)}</div>`;
                info += `<div>时间倍速: ${timeScale}x</div>`;
                
                // 显示每艘船的状态
                ships.forEach(ship => {
                    if (ship.type === 'dynamic') {
                        const progress = ((ship.traveled / maxDist) * 100).toFixed(1);
                        const status = ship.traveled >= maxDist ? '✅' : '🚢';
                        // 优先显示自定义船名，如果没有则显示ID
                        const displayName = ship.name || ship.id;
                        info += `<div style="margin-top: 3px;">${status} ${displayName}: ${ship.traveled.toFixed(1)}/${maxDist}nm (${progress}%)</div>`;
                    }
                });
                
                updateStatus('运行中 🟢', info);
            }
            
            // 所有动态船都已完成
            if (activeCount === 0) {
                pauseAnim();
                updateStatus('已完成 ✅', '<div style="color: #28a745; font-weight: 600;">所有船舶已到达航程限制</div>');
            }
        }, 1000 / frameRate);  // 30fps
        
        console.log(`✅ 动画已开始 (时间倍速: ${timeScale}x, 帧率: ${frameRate}fps)`);
    }
    
    // 暂停动画
    function pauseAnim() {
        if (shipAnimTimer) {
            clearInterval(shipAnimTimer);
            shipAnimTimer = null;
        }
        isAnimRunning = false;
        updateStatus('已暂停 ⏸️');
        console.log('⏸️ 动画已暂停');
    }
    
    // 重置动画
    function resetAnim() {
        pauseAnim();
        
        if (shipAnimSource) {
            shipAnimSource.clear();
        }
        
        ships = [];
        simTime = 0;
        updateStatus('已重置 🔄', '');
        console.log('🔄  动画已重置');
    }
    
    // 绑定控制按钮
    document.getElementById('start-anim-btn').addEventListener('click', startAnim);
    document.getElementById('pause-anim-btn').addEventListener('click', pauseAnim);
    document.getElementById('reset-anim-btn').addEventListener('click', resetAnim);
    
    // 航迹显示切换
    document.getElementById('show-tracks').addEventListener('change', function() {
        if (ships.length > 0) {
            drawShips();
        }
    });
    
    // ==================== 避碰演示动画 ====================
    let demoShips = [];
    let demoAnimTimer = null;
    let demoSimTime = 0;
    let demoAnimLayer = null;
    let demoAnimSource = null;
    
    // 上传route_config2.json按钮
    document.getElementById('upload-route-config2-btn').addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        document.getElementById('route-config2-file-input').click();
    });
    
    // 处理route_config2.json文件上传
    document.getElementById('route-config2-file-input').addEventListener('change', function(e) {
        const file = e.target.files[0];
        if (!file) return;
        
        const reader = new FileReader();
        reader.onload = function(event) {
            try {
                const configData = JSON.parse(event.target.result);
                
                // 验证数据格式
                if (!configData.route || !configData.route.path || !Array.isArray(configData.route.path)) {
                    throw new Error('配置文件格式不正确：缺少 route.path');
                }
                
                if (configData.route.path.length < 2) {
                    throw new Error('路径点数量不足（至少需要2个点）');
                }
                
                // 存储到全局变量
                window.routeConfig2 = configData;
                
                console.log('✅ route_config2.json 已上传');
                console.log(`   - 航点数: ${configData.route.path.length}`);
                console.log(`   - 起点: [${configData.route.path[0][0].toFixed(6)}, ${configData.route.path[0][1].toFixed(6)}]`);
                console.log(`   - 终点: [${configData.route.path[configData.route.path.length-1][0].toFixed(6)}, ${configData.route.path[configData.route.path.length-1][1].toFixed(6)}]`);
                
                alert(`✅ route_config2.json 上传成功！\n\n航点数: ${configData.route.path.length}\n现在可以点击"开始避碰演示"使用此轨迹`);
                
            } catch (error) {
                console.error('加载route_config2.json失败:', error);
                alert(`❌ 文件加载失败：\n\n${error.message}\n\n请确保文件格式正确`);
            }
        };
        
        reader.readAsText(file);
        
        // 清空input，允许重复上传同一文件
        e.target.value = '';
    });
    
    // 上传route_config1.json按钮
    document.getElementById('upload-route-config1-btn').addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        document.getElementById('route-config1-file-input').click();
    });
    
    // 处理route_config1.json文件上传（用于显示轨迹）
    document.getElementById('route-config1-file-input').addEventListener('change', function(e) {
        const file = e.target.files[0];
        if (!file) return;
        
        const reader = new FileReader();
        reader.onload = function(event) {
            try {
                const configData = JSON.parse(event.target.result);
                
                // 验证数据格式
                if (!configData.route || !configData.route.path || !Array.isArray(configData.route.path)) {
                    throw new Error('配置文件格式不正确：缺少 route.path');
                }
                
                if (configData.route.path.length < 2) {
                    throw new Error('路径点数量不足（至少需要2个点）');
                }
                
                // 存储到全局变量
                window.routeConfig1 = configData;
                
                console.log('✅ route_config1.json 已上传');
                console.log(`   - 航点数: ${configData.route.path.length}`);
                console.log(`   - 起点: [${configData.route.path[0][0].toFixed(6)}, ${configData.route.path[0][1].toFixed(6)}]`);
                console.log(`   - 终点: [${configData.route.path[configData.route.path.length-1][0].toFixed(6)}, ${configData.route.path[configData.route.path.length-1][1].toFixed(6)}]`);
                
                alert(`✅ route_config1.json 上传成功！\n\n航点数: ${configData.route.path.length}\n\n💡 现在点击"开始避碰演示"将：\n- 显示此轨迹（实线）\n- 播放route_config2的船舶运动`);
                
            } catch (error) {
                console.error('加载route_config1.json失败:', error);
                alert(`❌ 文件加载失败：\n\n${error.message}\n\n请确保文件格式正确`);
            }
        };
        
        reader.readAsText(file);
        
        // 清空input，允许重复上传同一文件
        e.target.value = '';
    });
    
    // route_config1轨迹显示图层（全局变量）
    let routeConfig1Layer = null;
    let routeConfig1Source = null;
    // APF避碰轨迹图层
    let apfTrajectoryLayer = null;
    let apfTrajectorySource = null;

    function ensureApfTrajectoryLayer() {
        if (apfTrajectoryLayer && apfTrajectorySource) {
            return;
        }

        apfTrajectorySource = new ol.source.Vector();
        apfTrajectoryLayer = new ol.layer.Vector({
            source: apfTrajectorySource,
            zIndex: 10003,
            updateWhileAnimating: true,
            updateWhileInteracting: true
        });
        map.addLayer(apfTrajectoryLayer);
        console.log('✅ APF避碰轨迹图层已创建');
    }

    function displayApfTrajectory(trajectory) {
        if (!trajectory || !trajectory.points || !trajectory.points.length) {
            console.warn('⚠️ 无效的APF轨迹数据，无法显示');
            return;
        }

        ensureApfTrajectoryLayer();
        apfTrajectorySource.clear();

        const coords = trajectory.points.map(point => ol.proj.fromLonLat(point));
        if (coords.length < 2) {
            console.warn('⚠️ APF轨迹航点不足2个，无法绘制线路');
            return;
        }

        const lineFeature = new ol.Feature({
            geometry: new ol.geom.LineString(coords)
        });
        lineFeature.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: '#0066FF',
                width: 4
            })
        }));

        const startFeature = new ol.Feature({
            geometry: new ol.geom.Point(coords[0])
        });
        startFeature.setStyle(new ol.style.Style({
            image: new ol.style.Circle({
                radius: 7,
                fill: new ol.style.Fill({ color: '#0dbf4c' }),
                stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 })
            }),
            text: new ol.style.Text({
                text: 'APF起点',
                offsetY: -16,
                font: 'bold 12px Arial',
                fill: new ol.style.Fill({ color: '#0dbf4c' }),
                stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 })
            })
        }));

        const endFeature = new ol.Feature({
            geometry: new ol.geom.Point(coords[coords.length - 1])
        });
        endFeature.setStyle(new ol.style.Style({
            image: new ol.style.Circle({
                radius: 7,
                fill: new ol.style.Fill({ color: '#ff1744' }),
                stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 })
            }),
            text: new ol.style.Text({
                text: 'APF终点',
                offsetY: -16,
                font: 'bold 12px Arial',
                fill: new ol.style.Fill({ color: '#ff1744' }),
                stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 })
            })
        }));

        apfTrajectorySource.addFeature(lineFeature);
        apfTrajectorySource.addFeature(startFeature);
        apfTrajectorySource.addFeature(endFeature);

        const extent = apfTrajectorySource.getExtent();
        if (extent && extent.every(Number.isFinite)) {
            map.getView().fit(extent, { padding: [80, 80, 80, 80], duration: 1000 });
        }

        window.latestApfTrajectory = trajectory;
        const clearBtn = document.getElementById('clear-apf-trajectory-btn');
        if (clearBtn) {
            clearBtn.disabled = false;
        }
        console.log(`✅ 已显示APF避碰轨迹（${trajectory.points.length}个航点）`);
    }

    function clearApfTrajectory() {
        if (apfTrajectorySource) {
            apfTrajectorySource.clear();
        }
        window.latestApfTrajectory = null;
        const clearBtn = document.getElementById('clear-apf-trajectory-btn');
        if (clearBtn) {
            clearBtn.disabled = true;
        }
        console.log('🧹 已清除APF避碰轨迹');
    }
    
    // 显示route_config1的轨迹（实线）
    function displayRouteConfig1Trajectory(pathPoints) {
        console.log('🎨 显示route_config1轨迹（实线）');
        
        // 如果图层不存在，则创建
        if (!routeConfig1Layer) {
            routeConfig1Source = new ol.source.Vector();
            routeConfig1Layer = new ol.layer.Vector({
                source: routeConfig1Source,
                zIndex: 10001,  // 比避碰演示图层低一点
                updateWhileAnimating: true,
                updateWhileInteracting: true
            });
            map.addLayer(routeConfig1Layer);
            console.log('✅ route_config1轨迹图层已创建');
        }
        
        // 清空之前的轨迹
        routeConfig1Source.clear();
        
        // 转换路径点为地图坐标
        const pathCoords = pathPoints.map(point => ol.proj.fromLonLat(point));
        
        // 添加起点标记（绿色）
        const startFeature = new ol.Feature({
            geometry: new ol.geom.Point(pathCoords[0])
        });
        startFeature.setStyle(new ol.style.Style({
            image: new ol.style.Circle({
                radius: 8,
                fill: new ol.style.Fill({ color: '#28a745' }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
            }),
            text: new ol.style.Text({
                text: '起点',
                offsetY: -15,
                font: 'bold 12px Arial',
                fill: new ol.style.Fill({ color: '#28a745' }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
            })
        }));
        
        // 添加终点标记（红色）
        const endFeature = new ol.Feature({
            geometry: new ol.geom.Point(pathCoords[pathCoords.length - 1])
        });
        endFeature.setStyle(new ol.style.Style({
            image: new ol.style.Circle({
                radius: 8,
                fill: new ol.style.Fill({ color: '#dc3545' }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 })
            }),
            text: new ol.style.Text({
                text: '终点',
                offsetY: -15,
                font: 'bold 12px Arial',
                fill: new ol.style.Fill({ color: '#dc3545' }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 })
            })
        }));
        
        // 添加路径线（虚线，橙色）
        const lineFeature = new ol.Feature({
            geometry: new ol.geom.LineString(pathCoords)
        });
        lineFeature.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: '#FF9800',
                width: 3,
                lineDash: [10, 5]  // 虚线
            })
        }));
        
        // 添加到图层
        routeConfig1Source.addFeature(lineFeature);
        routeConfig1Source.addFeature(startFeature);
        routeConfig1Source.addFeature(endFeature);
        
        console.log(`✅ route_config1轨迹已显示（${pathPoints.length}个航点）`);
        
        // 缩放到轨迹范围
        const extent = routeConfig1Source.getExtent();
        map.getView().fit(extent, { padding: [100, 100, 100, 100], duration: 1000 });
    }
    
    // 初始化演示动画图层
    function initDemoAnimLayer() {
        if (!demoAnimLayer) {
            demoAnimSource = new ol.source.Vector();
            demoAnimLayer = new ol.layer.Vector({
                source: demoAnimSource,
                zIndex: 10002,  // 比普通动画层高
                updateWhileAnimating: true,
                updateWhileInteracting: true
            });
            map.addLayer(demoAnimLayer);
            console.log('✅ 避碰演示图层已创建');
        }
    }
    
    // 开始避碰演示
    document.getElementById('apply-avoid-btn').addEventListener('click', function() {
        // 播放运动时优先使用route_config2.json的路径
        let demoPath = null;
        let pathSource = '';
        
        if (window.routeConfig2 && window.routeConfig2.route && window.routeConfig2.route.path && window.routeConfig2.route.path.length >= 2) {
            demoPath = window.routeConfig2.route.path;
            pathSource = 'route_config2.json';
            console.log('✅ 使用 route_config2.json 的路径进行播放运动');
        } else if (apfConfig.ownShip && apfConfig.ownShip.path && apfConfig.ownShip.path.length >= 2) {
            demoPath = apfConfig.ownShip.path;
            pathSource = 'apfConfig';
            console.log('⚠️ route_config2.json 不可用，使用 apfConfig 的路径');
        } else {
            alert('⚠️ 请先上传 route_config2.json 或加载路径数据！');
            return;
        }
        
        // 显示轨迹时优先使用route_config1.json
        let displayPath = null;
        let displaySource = '';
        
        if (window.routeConfig1 && window.routeConfig1.route && window.routeConfig1.route.path && window.routeConfig1.route.path.length >= 2) {
            displayPath = window.routeConfig1.route.path;
            displaySource = 'route_config1.json';
            console.log('✅ 使用 route_config1.json 的路径显示轨迹');
        } else {
            displayPath = demoPath;
            displaySource = pathSource;
            console.log('⚠️ route_config1.json 不可用，使用演示路径显示轨迹');
        }
        
        console.log(`🎬 开始避碰演示`);
        console.log(`   - 显示轨迹: ${displaySource} (${displayPath.length}个航点)`);
        console.log(`   - 播放运动: ${pathSource} (${demoPath.length}个航点)`);
        
        // 停止之前的演示（但不清除route_config1轨迹）
        stopDemoAnimation();
        
        // 初始化演示图层
        initDemoAnimLayer();
        
        // 在停止旧演示后，重新显示route_config1的轨迹
        if (window.routeConfig1 && window.routeConfig1.route && window.routeConfig1.route.path && window.routeConfig1.route.path.length >= 2) {
            displayRouteConfig1Trajectory(window.routeConfig1.route.path);
        }
        
        // 创建本船（使用demoPath）
        demoShips = [
            {
                id: '本船',
                type: 'own',
                lon: demoPath[0][0],
                lat: demoPath[0][1],
                heading: 0,
                speed: 20,
                path: demoPath,
                pathIndex: 0,
                track: [[demoPath[0][0], demoPath[0][1]]],
                traveled: 0
            }
        ];
        
        // 计算本船初始航向
        if (demoPath.length > 1) {
            const next = demoPath[1];
            const dx = next[0] - demoPath[0][0];
            const dy = next[1] - demoPath[0][1];
            demoShips[0].heading = Math.atan2(dx, dy);
        }
        
        // 加载动态障碍船（如果APF配置中有）
        apfConfig.dynamicObstacles.forEach(obs => {
            demoShips.push({
                id: obs.id,
                name: obs.name,  // 添加自定义船名
                type: 'dynamic',
                lon: obs.lon,
                lat: obs.lat,
                heading: obs.heading,
                speed: obs.speed,
                track: [[obs.lon, obs.lat]],
                traveled: 0
            });
        });
        
        console.log(`✅ 演示已创建: 本船 + ${apfConfig.dynamicObstacles.length} 艘动态障碍船`);
        
        // 显示结果
        document.getElementById('avoid-result').style.display = 'block';
        document.getElementById('avoid-result-text').innerHTML = `
            ✅ 避碰演示已启动<br>
            显示轨迹: ${displaySource}<br>
            播放运动: ${pathSource}<br>
            本船起点: [${demoPath[0][0].toFixed(6)}, ${demoPath[0][1].toFixed(6)}]<br>
            <span style="color: #666; font-size: 11px;">航点数: ${demoPath.length}, 动态障碍船: ${apfConfig.dynamicObstacles.length}</span>
        `;
        
        // 显示停止按钮
        document.getElementById('apply-avoid-btn').style.display = 'none';
        document.getElementById('stop-demo-btn').style.display = 'block';
        
        // 开始演示动画
        startDemoAnimation();
    });
    
    // 清除APF轨迹按钮
    const clearApfBtn = document.getElementById('clear-apf-trajectory-btn');
    if (clearApfBtn) {
        clearApfBtn.addEventListener('click', () => {
            clearApfTrajectory();
        });
    }

    // 开始避碰计算按钮
    document.getElementById('start-apf-calculation-btn').addEventListener('click', async function() {
        console.log('🧮 开始避碰计算，连接到 API 服务器...');
        
        // 创建 AbortController 用于超时控制
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000); // 5秒超时
        
        try {
            // 首先检查API服务器是否运行
            const healthResponse = await fetch('http://localhost:5400/api/health', {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json'
                },
                signal: controller.signal
            });
            
            clearTimeout(timeoutId);
            
            if (!healthResponse.ok) {
                throw new Error('API服务器响应错误');
            }
            
            // 检查是否有路径数据
            const routeCheckResponse = await fetch('http://localhost:5400/api/route_config', {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json'
                }
            });
            
            if (!routeCheckResponse.ok) {
                alert('⚠️ 路径数据不存在！\n\n请先完成路径规划，或确保已发送路径数据到API服务器。');
                return;
            }
            
            // 触发仿真运行
            console.log('🚀 触发APF避碰仿真运行...');
            const runResponse = await fetch('http://localhost:5400/api/run_simulation', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                }
            });
            
            if (!runResponse.ok) {
                const errorData = await runResponse.json();
                throw new Error(errorData.message || '启动仿真失败');
            }
            
            const startResult = await runResponse.json();
            console.log('✅ 仿真已启动:', startResult);
            
            // 显示启动提示
            const resultTextarea = document.getElementById('apf-calculation-result');
            resultTextarea.value = '🚀 仿真正在运行中，请稍候...\n\n这可能需要几秒钟到几分钟的时间，取决于路径复杂度和障碍物数量。';
            
            // 轮询检查仿真状态和结果
            const checkInterval = setInterval(async () => {
                try {
                    const statusResponse = await fetch('http://localhost:5400/api/simulation_status', {
                        method: 'GET',
                        headers: {
                            'Content-Type': 'application/json'
                        }
                    });
                    
                    if (statusResponse.ok) {
                        const statusData = await statusResponse.json();
                        console.log('📊 仿真状态:', statusData); // 调试信息
                        
                        // 处理仿真完成状态
                        if (statusData.status === 'finished' || (statusData.status === 'stopped' && statusData.result)) {
                            // 仿真完成，显示结果
                            clearInterval(checkInterval);
                            const result = statusData.result;
                            
                            if (result && result.status === 'success') {
                                resultTextarea.value = result.result_text || '仿真完成，但未返回详细结果。';
                                console.log('✅ 仿真完成:', result);
                                if (result.trajectory) {
                                    displayApfTrajectory(result.trajectory);
                                } else {
                                    console.warn('⚠️ 仿真结果未包含轨迹数据');
                                }
                            } else if (result) {
                                resultTextarea.value = result.result_text || result.error || '仿真运行失败';
                                console.error('❌ 仿真失败:', result);
                                clearApfTrajectory();
                            } else {
                                resultTextarea.value = '仿真已完成，但未返回结果数据。';
                                clearApfTrajectory();
                            }
                        } 
                        // 处理仿真错误状态
                        else if (statusData.status === 'error') {
                            clearInterval(checkInterval);
                            const result = statusData.result;
                            if (result) {
                                resultTextarea.value = result.result_text || result.error || '仿真运行出错';
                                console.error('❌ 仿真错误:', result);
                                clearApfTrajectory();
                            } else {
                                resultTextarea.value = '仿真运行出错，但未返回详细错误信息。';
                            }
                        }
                        // 处理运行中状态
                        else if (statusData.status === 'running') {
                            // 仍在运行，更新状态
                            resultTextarea.value = '🚀 仿真正在运行中...\n\n请稍候，这可能需要一些时间。';
                        }
                        // 处理停止状态（无结果）
                        else if (statusData.status === 'stopped') {
                            // 仿真已停止但无结果，可能是刚启动或已停止
                            if (!statusData.result) {
                                resultTextarea.value = '⏸️ 仿真已停止（无结果数据）';
                            }
                        }
                    }
                } catch (error) {
                    console.error('检查仿真状态失败:', error);
                }
            }, 1000); // 每秒检查一次
            
            // 设置超时，30秒后停止检查
            setTimeout(() => {
                clearInterval(checkInterval);
                if (resultTextarea.value.includes('正在运行中')) {
                    resultTextarea.value += '\n\n⚠️ 检查超时，但仿真可能仍在运行。请手动刷新或重新点击按钮查看结果。';
                }
            }, 300000); // 5分钟超时
            
        } catch (error) {
            clearTimeout(timeoutId);
            
            if (error.name === 'AbortError') {
                console.error('❌ API 连接超时');
                alert('❌ API 连接超时：\n请确保 APF(2).py 服务器正在运行（端口 5400）');
            } else if (error.message.includes('Failed to fetch') || error.message.includes('NetworkError')) {
                console.error('❌ 无法连接到 API 服务器');
                alert('❌ 无法连接到 API 服务器：\n请确保 APF(2).py 服务器正在运行（端口 5400）\n\n启动命令：python "auther_test/APF(2).py"');
            } else {
                console.error('❌ API 连接错误:', error);
                alert('❌ 错误：\n' + error.message);
            }
        }
    });
    
    // 开始演示动画
    function startDemoAnimation() {
        let timeScale = parseFloat(document.getElementById('demo-speed').value) || 200;
        const frameRate = 30;  // 30帧/秒
        
        demoSimTime = 0;
        let lastFrameTime = Date.now();
        
        demoAnimTimer = setInterval(() => {
            // 动态读取倍速
            const speedControl = document.getElementById('demo-speed');
            if (speedControl) {
                timeScale = parseFloat(speedControl.value) || 200;
            }
            
            // 计算实际时间步长（受倍速影响）
            const currentTime = Date.now();
            const realDeltaTime = (currentTime - lastFrameTime) / 1000;  // 实际流逝的秒数
            lastFrameTime = currentTime;
            
            // 物理时间 = 实际时间 × 倍速
            const physicalDeltaTime = realDeltaTime * timeScale;
            
            demoSimTime += physicalDeltaTime;
            updateDemoShips(physicalDeltaTime);
            drawDemoShips();
            
            // 每5秒输出一次进度
            if (Math.floor(demoSimTime) % 5 === 0 && Math.floor(demoSimTime) !== Math.floor(demoSimTime - physicalDeltaTime)) {
                const ownShip = demoShips[0];
                console.log(`🚢 演示进度: ${Math.floor(demoSimTime)}秒, 航点 ${ownShip.pathIndex}/${ownShip.path.length}, 倍速${timeScale}x`);
            }
            
            // 检查是否完成（本船到达路径终点）
            if (demoShips.length > 0) {
                const ownShip = demoShips[0];
                if (ownShip.path && ownShip.pathIndex >= ownShip.path.length - 1) {
                    // 检查距离终点
                    const lastPoint = ownShip.path[ownShip.path.length - 1];
                    const distToEnd = computeDistance(ownShip.lon, ownShip.lat, lastPoint[0], lastPoint[1]);
                    
                    if (distToEnd < 0.1) {  // 距离终点小于0.1海里
                        console.log(`✅ 演示完成 - 本船已到达终点，总用时${Math.floor(demoSimTime)}秒`);
                        stopDemoAnimation();
                        alert('✅ 避碰演示完成！');
                    }
                }
            }
        }, 1000 / frameRate);
        
        console.log(`✅ 演示动画已开始 (倍速: ${timeScale}x)`);
    }
    
    // 更新演示船舶位置
    function updateDemoShips(deltaSeconds) {
        const maxDist = 50;  // 最大航程50海里
        
        demoShips.forEach(ship => {
            if (ship.type === 'own') {
                // 本船：沿规划路径移动
                if (ship.path && ship.pathIndex < ship.path.length - 1) {
                    const targetWaypoint = ship.path[ship.pathIndex + 1];
                    const targetLon = targetWaypoint[0];
                    const targetLat = targetWaypoint[1];
                    
                    const distToWaypoint = computeDistance(ship.lon, ship.lat, targetLon, targetLat);
                    const speedMPS = ship.speed * 1852.0 / 3600.0;
                    const moveDistance = speedMPS * deltaSeconds;
                    const moveDistanceNM = moveDistance / 1852.0;
                    
                    if (distToWaypoint <= moveDistanceNM) {
                        ship.lon = targetLon;
                        ship.lat = targetLat;
                        ship.traveled += distToWaypoint;
                        ship.pathIndex++;
                        
                        if (ship.pathIndex < ship.path.length - 1) {
                            const nextWaypoint = ship.path[ship.pathIndex + 1];
                            const dx = nextWaypoint[0] - ship.lon;
                            const dy = nextWaypoint[1] - ship.lat;
                            ship.heading = Math.atan2(dx, dy);
                        }
                    } else {
                        // 使用直线插值
                        const dx = targetLon - ship.lon;
                        const dy = targetLat - ship.lat;
                        ship.heading = Math.atan2(dx, dy);
                        
                        const ratio = moveDistanceNM / distToWaypoint;
                        ship.lon = ship.lon + dx * ratio;
                        ship.lat = ship.lat + dy * ratio;
                        ship.traveled += moveDistanceNM;
                    }
                }
                
                ship.track.push([ship.lon, ship.lat]);
                
            } else if (ship.type === 'dynamic' && ship.traveled < maxDist) {
                // 动态障碍船：直线航行
                const [newLon, newLat] = computeNewPosition(
                    ship.lon, ship.lat, ship.heading, ship.speed, deltaSeconds
                );
                
                const moved = computeDistance(ship.lon, ship.lat, newLon, newLat);
                ship.lon = newLon;
                ship.lat = newLat;
                ship.traveled += moved;
                ship.track.push([newLon, newLat]);
            }
        });
    }
    
    // 绘制演示船舶
    function drawDemoShips() {
        if (!demoAnimSource) return;
        
        demoAnimSource.clear();
        
        demoShips.forEach(ship => {
            // 绘制船舶图标
            const shipFeature = new ol.Feature({
                geometry: new ol.geom.Point(ol.proj.fromLonLat([ship.lon, ship.lat]))
            });
            
            const headingDeg = Math.round(ship.heading * 180 / Math.PI);
            const speedText = ship.speed.toFixed(1);
            const distText = ship.traveled.toFixed(1);
            
            let shipColor, shipIcon;
            if (ship.type === 'own') {
                shipColor = '#28a745';  // 绿色
                shipIcon = '🟢';
            } else if (ship.type === 'dynamic') {
                shipColor = '#FF6B35';  // 橙色
                shipIcon = '🟠';
                
                // 为动态障碍船绘制虚线安全圈（5海里）
                const circleGeom = new ol.geom.Circle(
                    ol.proj.fromLonLat([ship.lon, ship.lat]),
                    5 * 1852  // 5nm -> meters (1nm = 1852m)
                );
                
                const circleFeature = new ol.Feature({
                    geometry: circleGeom
                });
                
                circleFeature.setStyle(new ol.style.Style({
                    stroke: new ol.style.Stroke({
                        color: 'rgba(255, 107, 53, 0.8)',  // 橙色
                        width: 2,
                        lineDash: [10, 10]  // 虚线样式
                    }),
                    fill: new ol.style.Fill({
                        color: 'rgba(255, 107, 53, 0.1)'  // 半透明填充
                    })
                }));
                
                demoAnimSource.addFeature(circleFeature);
            } else {
                shipColor = '#2196F3';  // 蓝色
                shipIcon = '🔵';
            }
            
            // 优先显示自定义船名，如果没有则显示ID
            const displayName = ship.name || ship.id;
            
            shipFeature.setStyle(new ol.style.Style({
                image: new ol.style.Icon({
                    src: 'legend_out/ship/ship.png',
                    scale: 0.7,
                    rotation: ship.heading,
                    rotateWithView: false,
                    anchor: [0.5, 0.5],
                    color: shipColor
                }),
                text: new ol.style.Text({
                    text: `${shipIcon} ${displayName}\n${headingDeg}° ${speedText}kn\n${distText}nm`,
                    offsetY: -35,
                    font: 'bold 11px Arial',
                    fill: new ol.style.Fill({ color: shipColor }),
                    stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 }),
                    textAlign: 'center',
                    backgroundFill: new ol.style.Fill({ color: 'rgba(255, 255, 255, 0.9)' }),
                    padding: [2, 4, 2, 4]
                })
            }));
            demoAnimSource.addFeature(shipFeature);
            
            // 绘制轨迹（不显示route_config2的规划路径）
            if (ship.type === 'own') {
                // 只显示已走过的轨迹（深绿色实线）
                if (ship.track.length >= 2) {
                    const trackCoords = ship.track.map(c => ol.proj.fromLonLat(c));
                    const trackFeature = new ol.Feature({
                        geometry: new ol.geom.LineString(trackCoords)
                    });
                    trackFeature.setStyle(new ol.style.Style({
                        stroke: new ol.style.Stroke({
                            color: 'rgba(40, 167, 69, 1.0)',  // 深绿色完全不透明
                            width: 5
                        })
                    }));
                    demoAnimSource.addFeature(trackFeature);
                }
            } else if (ship.type === 'dynamic') {
                // 动态障碍船：只显示已走过的轨迹（橙色实线）
                if (ship.track.length >= 2) {
                    const trackCoords = ship.track.map(c => ol.proj.fromLonLat(c));
                    const trackFeature = new ol.Feature({
                        geometry: new ol.geom.LineString(trackCoords)
                    });
                    trackFeature.setStyle(new ol.style.Style({
                        stroke: new ol.style.Stroke({
                            color: 'rgba(255, 107, 53, 1.0)',  // 橙色完全不透明
                            width: 5
                        })
                    }));
                    demoAnimSource.addFeature(trackFeature);
                }
            }
        });
    }
    
    // 停止演示动画
    function stopDemoAnimation() {
        if (demoAnimTimer) {
            clearInterval(demoAnimTimer);
            demoAnimTimer = null;
        }
        
        if (demoAnimSource) {
            demoAnimSource.clear();
        }
        
        // 注意：不清除route_config1的轨迹，让它保持显示作为参考
        // 如果需要清除，用户可以刷新页面或重新上传
        
        demoShips = [];
        demoSimTime = 0;
        
        document.getElementById('apply-avoid-btn').style.display = 'block';
        document.getElementById('stop-demo-btn').style.display = 'none';
        document.getElementById('avoid-result').style.display = 'none';
        
        console.log('⏹️ 演示动画已停止（route_config1轨迹保留）');
    }
    
    // 停止演示按钮
    document.getElementById('stop-demo-btn').addEventListener('click', function() {
        stopDemoAnimation();
        alert('✅ 演示已停止');
    });
    
    // 重置轨迹按钮
    document.getElementById('reset-trajectory-btn').addEventListener('click', function() {
        // 清除route_config1的轨迹显示
        if (routeConfig1Source) {
            routeConfig1Source.clear();
            console.log('✅ route_config1轨迹已清除');
        }
        
        // 清除全局变量
        window.routeConfig1 = null;
        
        alert('✅ 轨迹已重置！');
    });
    
    console.log('✅ APF配置面板初始化完成（包含动态船舶动画系统和避碰演示）');
}

/**
 * 基于真实路径的避碰演示（更真实）
 * @param {number} crossLon - 交叉点经度
 * @param {number} crossLat - 交叉点纬度
 */
async function startRealisticCollisionDemo(crossLon, crossLat) {
    console.log(`🎬 启动真实路径避碰演示: 交叉点 [${crossLon}, ${crossLat}]`);
    
    try {
        // 1. 从服务器加载真实路径
        const response = await fetch('http://localhost:5300/get_route');
        if (!response.ok) {
            console.error('❌ 无法加载路径数据');
            return;
        }
        
        const configData = await response.json();
        
        if (!configData.route || !configData.route.path || configData.route.path.length < 2) {
            console.error('❌ 路径数据无效');
            return;
        }
        
        const realPath = configData.route.path;
        console.log(`✅ 加载真实路径: ${realPath.length} 个航点`);
        
        // 2. 在路径上找到离交叉点最近的点
        let minDist = Infinity;
        let crossIndex = -1;
        
        for (let i = 0; i < realPath.length; i++) {
            const dist = computeDistance(realPath[i][0], realPath[i][1], crossLon, crossLat);
            if (dist < minDist) {
                minDist = dist;
                crossIndex = i;
            }
        }
        
        if (crossIndex === -1 || minDist > 1.0) {
            console.warn(`⚠️ 交叉点距离路径较远: ${minDist.toFixed(2)} 海里`);
        }
        
        const actualCrossPoint = realPath[crossIndex];
        console.log(`✅ 找到交叉点: 索引${crossIndex}, 距离${minDist.toFixed(4)}海里`);
        console.log(`   交叉点坐标: [${actualCrossPoint[0].toFixed(6)}, ${actualCrossPoint[1].toFixed(6)}]`);
        
        // 3. 创建演示图层
        let demoLayer = map.getLayers().getArray().find(l => l.get('name') === 'realistic-demo-layer');
        if (!demoLayer) {
            const demoSource = new ol.source.Vector();
            demoLayer = new ol.layer.Vector({
                source: demoSource,
                zIndex: 1000
            });
            demoLayer.set('name', 'realistic-demo-layer');
            map.addLayer(demoLayer);
        }
        const demoSource = demoLayer.getSource();
        
        // 4. 计算本船在交叉点的航向
        let crossHeading = 0;
        if (crossIndex < realPath.length - 1) {
            const next = realPath[crossIndex + 1];
            const dx = next[0] - actualCrossPoint[0];
            const dy = next[1] - actualCrossPoint[1];
            crossHeading = Math.atan2(dx, dy);
        }
        
        // 5. 创建交叉船（在交叉点右侧8海里，向交叉点航行）
        const crossShipHeading = crossHeading - Math.PI / 2;  // 从右侧来（垂直交叉）
        const crossShipStartDist = 8;  // 海里
        const crossShipStartLon = actualCrossPoint[0] - crossShipStartDist * Math.sin(crossShipHeading) / (60 * Math.cos(actualCrossPoint[1] * Math.PI / 180));
        const crossShipStartLat = actualCrossPoint[1] - crossShipStartDist * Math.cos(crossShipHeading) / 60;
        
        // 6. 演示配置
        const demoConfig = {
            // 本船：沿真实路径航行
            ownShip: {
                id: '本船',
                lon: realPath[0][0],
                lat: realPath[0][1],
                heading: 0,
                speed: 20,  // 20节
                color: '#28a745',
                icon: '🟢',
                track: [],
                path: realPath,
                pathIndex: 0
            },
            // 交叉船：从右侧驶来
            crossShip: {
                id: '交叉船',
                lon: crossShipStartLon,
                lat: crossShipStartLat,
                heading: crossShipHeading + Math.PI,  // 指向交叉点
                speed: 18,
                color: '#2196F3',
                icon: '🔵',
                track: [],
                targetPoint: actualCrossPoint,
                created: false
            },
            // 避碰参数
            avoidance: {
                active: false,
                phase: 'normal',
                detectionDistance: 3.0,  // 3海里触发避碰
                turnAngle: Math.PI / 6,  // 右转30度
                parallelDistance: 1.5,
                turnRate: Math.PI / 18,
                originalHeading: 0,
                targetHeading: 0,
                parallelTraveled: 0,
                originalPathIndex: 0
            },
            crossPoint: actualCrossPoint,
            crossIndex: crossIndex,
            crossShipTriggerDist: 6,  // 本船距交叉点6海里时创建交叉船
            simTime: 0,
            maxTime: 600  // 最多10分钟
        };
        
        // 计算本船初始航向
        if (realPath.length > 1) {
            const next = realPath[1];
            const dx = next[0] - realPath[0][0];
            const dy = next[1] - realPath[0][1];
            demoConfig.ownShip.heading = Math.atan2(dx, dy);
        }
        
        demoConfig.ownShip.track.push([demoConfig.ownShip.lon, demoConfig.ownShip.lat]);
        
        console.log(`✅ 本船起点: [${demoConfig.ownShip.lon.toFixed(6)}, ${demoConfig.ownShip.lat.toFixed(6)}], 航向${(demoConfig.ownShip.heading * 180 / Math.PI).toFixed(1)}°`);
        console.log(`✅ 交叉船起点: [${crossShipStartLon.toFixed(6)}, ${crossShipStartLat.toFixed(6)}]`);
        console.log(`✅ 交叉船将在本船距交叉点${demoConfig.crossShipTriggerDist}海里时出现`);
        
        // 7. 启动动画（支持倍速）
        const frameRate = 30;  // 降低到30帧，减少计算量
        let timeScale = 500;  // 默认500倍速（更快）
        
        const animTimer = setInterval(() => {
            // 动态读取倍速（如果有倍速控制元素）
            const speedControl = document.getElementById('demo-speed');
            if (speedControl) {
                timeScale = parseFloat(speedControl.value) || 500;
            }
            
            // 正确的倍速计算：每帧推进 timeScale 秒的模拟时间
            const deltaSeconds = timeScale / frameRate;
            
            demoConfig.simTime += deltaSeconds;
            updateRealisticDemoShips(demoConfig, deltaSeconds);
            drawRealisticDemoShips(demoSource, demoConfig);
            
            // 每5秒输出一次进度日志
            if (Math.floor(demoConfig.simTime) % 5 === 0 && Math.floor(demoConfig.simTime) !== Math.floor(demoConfig.simTime - deltaSeconds)) {
                console.log(`🚢 演示进度: ${Math.floor(demoConfig.simTime)}秒, 航点 ${demoConfig.ownShip.pathIndex}/${demoConfig.ownShip.path.length}`);
            }
            
            // 检查结束条件
            if (demoConfig.ownShip.pathIndex >= demoConfig.ownShip.path.length - 1) {
                clearInterval(animTimer);
                console.log(`✅ 真实路径演示完成！总用时: ${Math.floor(demoConfig.simTime)}秒, 走完${demoConfig.ownShip.path.length}个航点`);
            }
            
            // 安全超时（防止无限运行）
            if (demoConfig.simTime > demoConfig.maxTime) {
                clearInterval(animTimer);
                console.log(`⏱️ 演示超时停止（${demoConfig.maxTime}秒）`);
            }
        }, 1000 / frameRate);
        
        // 保存定时器引用（用于停止）
        window.realisticDemoTimer = animTimer;
        
        console.log('✅ 真实路径避碰演示已启动');
        
    } catch (error) {
        console.error('❌ 启动演示失败:', error);
    }
}

/**
 * 更新真实演示船舶位置
 */
function updateRealisticDemoShips(config, deltaSeconds) {
    const ownShip = config.ownShip;
    const crossShip = config.crossShip;
    const avoid = config.avoidance;
    
    // 检查是否需要创建交叉船
    if (!crossShip.created) {
        const distToCross = computeDistance(
            ownShip.lon, ownShip.lat,
            config.crossPoint[0], config.crossPoint[1]
        );
        
        if (distToCross <= config.crossShipTriggerDist) {
            crossShip.created = true;
            crossShip.track.push([crossShip.lon, crossShip.lat]);
            console.log(`🔵 交叉船出现！距交叉点 ${distToCross.toFixed(2)} 海里`);
        }
    }
    
    // 计算两船距离（如果交叉船已创建）
    if (crossShip.created) {
        const distBetween = computeDistance(ownShip.lon, ownShip.lat, crossShip.lon, crossShip.lat);
        
        // 检查是否需要启动避碰
        if (!avoid.active && distBetween <= avoid.detectionDistance) {
            console.log(`⚠️ 检测到碰撞风险！距离 ${distBetween.toFixed(2)} 海里，启动避碰`);
            avoid.active = true;
            avoid.phase = 'turning_right';
            avoid.originalHeading = ownShip.heading;
            avoid.targetHeading = ownShip.heading + avoid.turnAngle;
            avoid.parallelTraveled = 0;
            avoid.originalPathIndex = ownShip.pathIndex;
        }
    }
    
    // 本船避碰逻辑
    if (avoid.active) {
        if (avoid.phase === 'turning_right') {
            const turnAmount = avoid.turnRate * deltaSeconds;
            const angleDiff = avoid.targetHeading - ownShip.heading;
            
            if (Math.abs(angleDiff) <= turnAmount) {
                ownShip.heading = avoid.targetHeading;
                avoid.phase = 'parallel';
                console.log('✅ 右转30度完成，开始平行航行');
            } else {
                ownShip.heading += Math.sign(angleDiff) * turnAmount;
            }
        } else if (avoid.phase === 'parallel') {
            if (avoid.parallelTraveled >= avoid.parallelDistance) {
                avoid.phase = 'turning_back';
                // 找到前方最近的路径点
                let targetWaypoint = null;
                let minDist = Infinity;
                for (let i = avoid.originalPathIndex + 1; i < ownShip.path.length; i++) {
                    const dist = computeDistance(ownShip.lon, ownShip.lat, ownShip.path[i][0], ownShip.path[i][1]);
                    if (dist < minDist) {
                        minDist = dist;
                        targetWaypoint = ownShip.path[i];
                        ownShip.pathIndex = i - 1;
                    }
                }
                
                if (targetWaypoint) {
                    const dx = targetWaypoint[0] - ownShip.lon;
                    const dy = targetWaypoint[1] - ownShip.lat;
                    avoid.targetHeading = Math.atan2(dx, dy);
                }
                console.log('✅ 平行航行完成，开始转回原航线');
            }
        } else if (avoid.phase === 'turning_back') {
            const turnAmount = avoid.turnRate * deltaSeconds;
            let angleDiff = avoid.targetHeading - ownShip.heading;
            
            if (angleDiff > Math.PI) angleDiff -= 2 * Math.PI;
            if (angleDiff < -Math.PI) angleDiff += 2 * Math.PI;
            
            if (Math.abs(angleDiff) <= turnAmount) {
                ownShip.heading = avoid.targetHeading;
                avoid.phase = 'resuming';
                console.log('✅ 转回完成，恢复航线');
            } else {
                ownShip.heading += Math.sign(angleDiff) * turnAmount;
            }
        } else if (avoid.phase === 'resuming') {
            if (ownShip.pathIndex < ownShip.path.length - 1) {
                const targetWaypoint = ownShip.path[ownShip.pathIndex + 1];
                const distToWaypoint = computeDistance(ownShip.lon, ownShip.lat, targetWaypoint[0], targetWaypoint[1]);
                
                if (distToWaypoint < 0.3) {
                    avoid.active = false;
                    avoid.phase = 'normal';
                    console.log('✅ 已恢复到原航线，避碰结束');
                }
            }
        }
        
        // 按当前航向移动
        const [newLon, newLat] = computeNewPosition(ownShip.lon, ownShip.lat, ownShip.heading, ownShip.speed, deltaSeconds);
        const moved = computeDistance(ownShip.lon, ownShip.lat, newLon, newLat);
        ownShip.lon = newLon;
        ownShip.lat = newLat;
        
        if (avoid.phase === 'parallel') {
            avoid.parallelTraveled += moved;
        }
        
    } else {
        // 正常沿路径航行
        if (ownShip.pathIndex < ownShip.path.length - 1) {
            const targetWaypoint = ownShip.path[ownShip.pathIndex + 1];
            const distToWaypoint = computeDistance(ownShip.lon, ownShip.lat, targetWaypoint[0], targetWaypoint[1]);
            const speedMPS = ownShip.speed * 1852.0 / 3600.0;
            const moveDistance = speedMPS * deltaSeconds;
            const moveDistanceNM = moveDistance / 1852.0;
            
            if (distToWaypoint <= moveDistanceNM) {
                ownShip.lon = targetWaypoint[0];
                ownShip.lat = targetWaypoint[1];
                ownShip.pathIndex++;
                
                if (ownShip.pathIndex < ownShip.path.length - 1) {
                    const nextWaypoint = ownShip.path[ownShip.pathIndex + 1];
                    const dx = nextWaypoint[0] - ownShip.lon;
                    const dy = nextWaypoint[1] - ownShip.lat;
                    ownShip.heading = Math.atan2(dx, dy);
                }
            } else {
                const dx = targetWaypoint[0] - ownShip.lon;
                const dy = targetWaypoint[1] - ownShip.lat;
                ownShip.heading = Math.atan2(dx, dy);
                
                const [newLon, newLat] = computeNewPosition(ownShip.lon, ownShip.lat, ownShip.heading, ownShip.speed, deltaSeconds);
                ownShip.lon = newLon;
                ownShip.lat = newLat;
            }
        }
    }
    
    ownShip.track.push([ownShip.lon, ownShip.lat]);
    
    // 移动交叉船（直线航行）
    if (crossShip.created) {
        const [newLon, newLat] = computeNewPosition(crossShip.lon, crossShip.lat, crossShip.heading, crossShip.speed, deltaSeconds);
        crossShip.lon = newLon;
        crossShip.lat = newLat;
        crossShip.track.push([newLon, newLat]);
    }
}

/**
 * 绘制真实演示船舶
 */
function drawRealisticDemoShips(source, config) {
    source.clear();
    
    const ships = [config.ownShip];
    if (config.crossShip.created) {
        ships.push(config.crossShip);
    }
    
    ships.forEach(ship => {
        // 绘制船舶
        const shipFeature = new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([ship.lon, ship.lat]))
        });
        
        const headingDeg = Math.round(ship.heading * 180 / Math.PI);
        const speedText = ship.speed.toFixed(1);
        
        shipFeature.setStyle(new ol.style.Style({
            image: new ol.style.Icon({
                src: 'legend_out/ship/ship.png',
                scale: 0.7,
                rotation: ship.heading,
                rotateWithView: false,
                anchor: [0.5, 0.5],
                color: ship.color
            }),
            text: new ol.style.Text({
                text: `${ship.icon} ${ship.id}\n${headingDeg}° ${speedText}kn`,
                offsetY: -35,
                font: 'bold 11px Arial',
                fill: new ol.style.Fill({ color: ship.color }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 3 }),
                textAlign: 'center',
                backgroundFill: new ol.style.Fill({ color: 'rgba(255, 255, 255, 0.9)' }),
                padding: [2, 4, 2, 4]
            })
        }));
        source.addFeature(shipFeature);
        
        // 绘制航迹线
        if (ship.track.length >= 2) {
            const trackCoords = ship.track.map(c => ol.proj.fromLonLat(c));
            const trackFeature = new ol.Feature({
                geometry: new ol.geom.LineString(trackCoords)
            });
            trackFeature.setStyle(new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color: ship.color,
                    width: 4
                })
            }));
            source.addFeature(trackFeature);
        }
    });
}

/**
 * 工具函数：计算新位置（经纬度）
 */
function computeNewPosition(lon, lat, heading, speedKnots, timeSeconds) {
    // 速度：节 → 米/秒
    const speedMPS = speedKnots * 1852.0 / 3600.0;
    const distMeters = speedMPS * timeSeconds;
    
    const R = 6371000;  // 地球半径（米）
    const latRad = lat * Math.PI / 180;
    
    // 航向：0=正北，π/2=正东，π=正南，3π/2=正西
    const dLat = (distMeters * Math.cos(heading)) / R;
    const dLon = (distMeters * Math.sin(heading)) / (R * Math.cos(latRad));
    
    const newLat = lat + (dLat * 180 / Math.PI);
    const newLon = lon + (dLon * 180 / Math.PI);
    
    return [newLon, newLat];
}

/**
 * 工具函数：计算两点距离（海里）
 */
function computeDistance(lon1, lat1, lon2, lat2) {
    const R = 3440.065;  // 地球半径（海里）
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

/**
 * 在固定位置创建避碰演示动画
 * @param {number} centerLon - 演示中心经度
 * @param {number} centerLat - 演示中心纬度
 */
function startFixedCollisionAvoidanceDemo(centerLon, centerLat) {
    console.log(`🎬 启动固定位置避碰演示: [${centerLon}, ${centerLat}]`);
    
    // 创建演示图层
    let demoLayer = map.getLayers().getArray().find(l => l.get('name') === 'fixed-demo-layer');
    if (!demoLayer) {
        const demoSource = new ol.source.Vector();
        demoLayer = new ol.layer.Vector({
            source: demoSource,
            zIndex: 1000
        });
        demoLayer.set('name', 'fixed-demo-layer');
        map.addLayer(demoLayer);
    }
    const demoSource = demoLayer.getSource();
    
    // 演示配置
    const demoConfig = {
        // 本船：从中心点左下方开始，向右上航行
        ownShip: {
            id: '本船-演示',
            lon: centerLon - 0.05,  // 往左5km
            lat: centerLat - 0.03,  // 往下3km
            heading: Math.PI / 4,   // 45度（东北方向）
            speed: 15,              // 15节
            color: '#28a745',
            icon: '🟢',
            track: []
        },
        // 交叉船：从中心点右上方开始，向左下航行（形成交叉）
        crossShip: {
            id: '交叉船-演示',
            lon: centerLon + 0.04,  // 往右4km
            lat: centerLat + 0.02,  // 往上2km
            heading: Math.PI * 5 / 4, // 225度（西南方向）
            speed: 18,              // 18节
            color: '#2196F3',
            icon: '🔵',
            track: []
        },
        // 避碰参数
        avoidance: {
            active: false,
            phase: 'normal',
            detectionDistance: 2.5,  // 2.5海里触发避碰
            turnAngle: Math.PI / 6,  // 右转30度
            parallelDistance: 1.5,   // 平行航行1.5海里
            turnRate: Math.PI / 18,  // 10度/秒
            originalHeading: 0,
            targetHeading: 0,
            parallelTraveled: 0
        },
        simTime: 0,
        maxTime: 300  // 最多模拟5分钟
    };
    
    // 初始化航迹
    demoConfig.ownShip.track.push([demoConfig.ownShip.lon, demoConfig.ownShip.lat]);
    demoConfig.crossShip.track.push([demoConfig.crossShip.lon, demoConfig.crossShip.lat]);
    
    // 动画定时器
    const frameRate = 60;
    const timeScale = 100;  // 100倍速
    const deltaSeconds = 1 / frameRate;
    
    const animTimer = setInterval(() => {
        demoConfig.simTime += deltaSeconds;
        
        // 更新船舶位置
        updateFixedDemoShips(demoConfig, deltaSeconds);
        
        // 绘制
        drawFixedDemoShips(demoSource, demoConfig);
        
        // 检查结束条件
        if (demoConfig.simTime > demoConfig.maxTime) {
            clearInterval(animTimer);
            console.log('✅ 固定演示完成');
        }
    }, 1000 / frameRate);
    
    console.log('✅ 固定避碰演示已启动');
}

/**
 * 更新固定演示船舶位置
 */
function updateFixedDemoShips(config, deltaSeconds) {
    const ownShip = config.ownShip;
    const crossShip = config.crossShip;
    const avoid = config.avoidance;
    
    // 计算两船距离
    const distBetween = computeDistance(ownShip.lon, ownShip.lat, crossShip.lon, crossShip.lat);
    
    // 检查是否需要启动避碰
    if (!avoid.active && distBetween <= avoid.detectionDistance) {
        console.log(`⚠️ 检测到碰撞风险！距离 ${distBetween.toFixed(2)} 海里，启动避碰`);
        avoid.active = true;
        avoid.phase = 'turning_right';
        avoid.originalHeading = ownShip.heading;
        avoid.targetHeading = ownShip.heading + avoid.turnAngle;
        avoid.parallelTraveled = 0;
    }
    
    // 本船避碰逻辑
    if (avoid.active) {
        if (avoid.phase === 'turning_right') {
            // 阶段1：右转
            const turnAmount = avoid.turnRate * deltaSeconds;
            const angleDiff = avoid.targetHeading - ownShip.heading;
            
            if (Math.abs(angleDiff) <= turnAmount) {
                ownShip.heading = avoid.targetHeading;
                avoid.phase = 'parallel';
                console.log('✅ 右转30度完成，开始平行航行');
            } else {
                ownShip.heading += Math.sign(angleDiff) * turnAmount;
            }
        } else if (avoid.phase === 'parallel') {
            // 阶段2：平行航行
            if (avoid.parallelTraveled >= avoid.parallelDistance) {
                avoid.phase = 'turning_back';
                avoid.targetHeading = avoid.originalHeading;
                console.log('✅ 平行航行完成，开始转回');
            }
        } else if (avoid.phase === 'turning_back') {
            // 阶段3：转回原航向
            const turnAmount = avoid.turnRate * deltaSeconds;
            let angleDiff = avoid.targetHeading - ownShip.heading;
            
            // 处理角度环绕
            if (angleDiff > Math.PI) angleDiff -= 2 * Math.PI;
            if (angleDiff < -Math.PI) angleDiff += 2 * Math.PI;
            
            if (Math.abs(angleDiff) <= turnAmount) {
                ownShip.heading = avoid.targetHeading;
                avoid.phase = 'completed';
                console.log('✅ 避碰完成，恢复原航向');
            } else {
                ownShip.heading += Math.sign(angleDiff) * turnAmount;
            }
        }
    }
    
    // 移动本船
    const [newOwnLon, newOwnLat] = computeNewPosition(
        ownShip.lon, ownShip.lat, ownShip.heading, ownShip.speed, deltaSeconds
    );
    const ownMoved = computeDistance(ownShip.lon, ownShip.lat, newOwnLon, newOwnLat);
    ownShip.lon = newOwnLon;
    ownShip.lat = newOwnLat;
    ownShip.track.push([newOwnLon, newOwnLat]);
    
    if (avoid.phase === 'parallel') {
        avoid.parallelTraveled += ownMoved;
    }
    
    // 移动交叉船（直线航行）
    const [newCrossLon, newCrossLat] = computeNewPosition(
        crossShip.lon, crossShip.lat, crossShip.heading, crossShip.speed, deltaSeconds
    );
    crossShip.lon = newCrossLon;
    crossShip.lat = newCrossLat;
    crossShip.track.push([newCrossLon, newCrossLat]);
}

/**
 * 绘制固定演示船舶
 */
function drawFixedDemoShips(source, config) {
    source.clear();
    
    [config.ownShip, config.crossShip].forEach(ship => {
        // 绘制船舶
        const shipFeature = new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([ship.lon, ship.lat]))
        });
        
        const headingDeg = Math.round(ship.heading * 180 / Math.PI);
        const speedText = ship.speed.toFixed(1);
        
        shipFeature.setStyle(new ol.style.Style({
            image: new ol.style.Icon({
                src: 'legend_out/ship/ship.png',
                scale: 0.6,
                rotation: ship.heading,
                rotateWithView: false,
                anchor: [0.5, 0.5],
                color: ship.color
            }),
            text: new ol.style.Text({
                text: `${ship.icon} ${ship.id}\n${headingDeg}° ${speedText}kn`,
                offsetY: -30,
                font: 'bold 10px Arial',
                fill: new ol.style.Fill({ color: ship.color }),
                stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 2 }),
                textAlign: 'center',
                backgroundFill: new ol.style.Fill({ color: 'rgba(255, 255, 255, 0.85)' }),
                padding: [2, 3, 2, 3]
            })
        }));
        source.addFeature(shipFeature);
        
        // 绘制航迹线
        if (ship.track.length >= 2) {
            const trackCoords = ship.track.map(c => ol.proj.fromLonLat(c));
            const trackFeature = new ol.Feature({
                geometry: new ol.geom.LineString(trackCoords)
            });
            trackFeature.setStyle(new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color: ship.color,
                    width: 3
                })
            }));
            source.addFeature(trackFeature);
        }
    });
}

/**
 * 当DOM加载完成后初始化电子海图应用
 */
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
        initializeChartApp();
        
        // 确保alerts.js加载完成后立即调用loadAlertsData
        setTimeout(() => {
            if (typeof loadAlertsData === 'function') {
                console.log('DOM加载完成，直接调用loadAlertsData');
                loadAlertsData();
            } else {
                console.warn('loadAlertsData函数尚未加载，稍后再试');
                // 再次尝试
                setTimeout(() => {
                    if (typeof loadAlertsData === 'function') {
                        console.log('再次尝试调用loadAlertsData');
                        loadAlertsData();
                    }
                }, 1000);
            }
        }, 500);
    });
} else {
    initializeChartApp();
    
    // 直接调用一次loadAlertsData确保报警数据加载
    setTimeout(() => {
        if (typeof loadAlertsData === 'function') {
            console.log('文档已加载，直接调用loadAlertsData');
            loadAlertsData();
        } else {
            console.warn('loadAlertsData函数尚未加载，稍后再试');
            // 再次尝试
            setTimeout(() => {
                if (typeof loadAlertsData === 'function') {
                    console.log('再次尝试调用loadAlertsData');
                    loadAlertsData();
                }
            }, 1000);
        }
    }, 500);
}
