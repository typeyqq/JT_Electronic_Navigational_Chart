# 电子海图比例尺与缩放级别配置指南

## 概述
本文档详细说明了电子海图查看器中比例尺与缩放级别(zoom)的映射关系，以及如何使用tippecanoe工具生成匹配的瓦片数据源。

## 当前比例尺配置

在app.js文件中，我们已配置了以下比例尺与缩放级别映射关系：

```javascript
const scales = [
    { scale: '15000', minZoom: 11, maxZoom: 14 },   // 15000比例尺: zoom 11-14
    { scale: '30000', minZoom: 10, maxZoom: 13 },    // 30000比例尺: zoom 10-13
    { scale: '50000', minZoom: 9, maxZoom: 12 },     // 50000比例尺: zoom 9-12
    { scale: '120000', minZoom: 8, maxZoom: 11 }     // 120000比例尺: zoom 8-11
];
```

## 比例尺与缩放级别匹配关系

| 比例尺 | 最小缩放级别 | 最大缩放级别 | 覆盖范围 |
|--------|--------------|--------------|----------|
| 15000  | 11           | 14           | 最详细的海图数据，用于高缩放级别 |
| 30000  | 10           | 13           | 中等详细数据，用于中高缩放级别 |
| 50000  | 9            | 12           | 中等数据，用于中等缩放级别 |
| 120000 | 8            | 11           | 概览数据，用于低缩放级别 |

## 使用tippecanoe生成瓦片数据

### 工具介绍
[tippecanoe](https://github.com/mapbox/tippecanoe) 是一个用于将GeoJSON数据转换为Mapbox矢量瓦片(.mbtiles)格式的工具。

### 生成命令格式

对于每个比例尺，您应该使用以下格式的命令生成瓦片数据：

```bash
# 15000比例尺 (zoom 11-14)
tippecanoe -o ACHARE_merged.mbtiles -Z 11 -z 14 ACHARE.geojson

# 30000比例尺 (zoom 10-13)
tippecanoe -o ACHARE_merged.mbtiles -Z 10 -z 13 ACHARE.geojson

# 50000比例尺 (zoom 9-12)
tippecanoe -o ACHARE_merged.mbtiles -Z 9 -z 12 ACHARE.geojson

# 120000比例尺 (zoom 8-11)
tippecanoe -o ACHARE_merged.mbtiles -Z 8 -z 11 ACHARE.geojson
```

> 注意：请将上述命令中的`ACHARE`替换为您实际的图层名称。

### 重要参数说明

- `-o <output_file>`: 指定输出的.mbtiles文件名
- `-Z <min_zoom>`: 指定最小缩放级别
- `-z <max_zoom>`: 指定最大缩放级别
- `<input_file>`: 输入的GeoJSON文件

## 瓦片服务器配置

生成的.mbtiles文件应部署到瓦片服务器上，并按照以下格式命名和组织：

```
/data/
  ├── 15000_achare/{z}/{x}/{y}.pbf
  ├── 30000_achare/{z}/{x}/{y}.pbf
  ├── 50000_achare/{z}/{x}/{y}.pbf
  └── 120000_achare/{z}/{x}/{y}.pbf
```

其中：
- `{scale}_{layer_name}`: 比例尺和图层名称的组合（注意图层名称使用小写）
- `{z}`: 缩放级别
- `{x}`, `{y}`: 瓦片坐标

## 代码中的瓦片加载逻辑

在app.js中，瓦片加载函数确保了只有在当前缩放级别在比例尺允许的范围内时才会请求瓦片：

```javascript
// 重要：确保比例尺的缩放级别范围正确匹配
if (zoom < scaleConfig.minZoom || zoom > scaleConfig.maxZoom) {
    console.log(`⏭️ [${scaleLayerId}] Zoom ${zoom} 超出范围 (${scaleConfig.minZoom}-${scaleConfig.maxZoom})，跳过加载`);
    tile.setFeatures([]);
    return;
}
```

## 边界图层特殊处理

对于边界图层（如海岸线、行政边界等），代码会优先使用15000比例尺的数据，以确保边界显示的清晰度：

```javascript
// 对于边界图层(如海岸线、行政边界等)，使用15000比例尺的图层以确保清晰度
// 对于其他图层，使用120000比例尺作为默认引用
const isBoundaryLayer = ['coalne_merged', 'admare_merged', 'ctnare_merged', 'ctsare_merged'].includes(layerConfig.id);
layer = isBoundaryLayer ? 
    allLayers[`${layerConfig.id}_15000`] || allLayers[`${layerConfig.id}_120000`] : 
    allLayers[`${layerConfig.id}_120000`];
```

## 日志记录

代码中包含详细的日志记录，可帮助排查问题：

```javascript
console.log(`✅ [${scaleLayerId}] Zoom ${zoom} 在范围内 (${scaleConfig.minZoom}-${scaleConfig.maxZoom})`);
console.log(`🌐 [${scaleLayerId}] 正在请求瓦片 z=${tileServerZoom}, x=${x}, y=${y}`);
console.log(`🔗 [${scaleLayerId}] 完整URL: ${tileUrl}`);
```

## 使用建议

1. **生成瓦片时**，确保为每个图层生成所有四个比例尺的数据
2. **更新比例尺配置**时，请同时更新tippecanoe命令中的-Z和-z参数
3. **部署到瓦片服务器**时，确保文件结构与代码中的URL模板匹配
4. **调试问题**时，可以通过浏览器的开发者工具查看控制台日志，了解瓦片加载情况

## 常见问题排查

1. **特定缩放级别没有数据显示**
   - 检查该缩放级别是否在对应比例尺的范围内
   - 确认瓦片服务器上是否存在该缩放级别的瓦片文件
   - 查看浏览器控制台日志，确认是否有瓦片加载错误

2. **边界显示不清晰**
   - 确保15000比例尺的数据已正确生成和部署
   - 检查边界图层是否正确配置为优先使用15000比例尺数据

3. **瓦片加载缓慢**
   - 考虑调整tippecanoe的其他参数，如最大文件大小、简化算法等
   - 确保瓦片服务器配置了适当的缓存策略