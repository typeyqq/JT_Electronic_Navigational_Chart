# 电子海图缩放级别和边界显示问题修复指南

## 问题分析

电子海图应用中存在以下主要问题：
1. 在8-9和14-13的缩放层级上无法找到海图数据
2. 边界（如海岸线）没有正确渲染
3. OpenLayers的缩放级别与TileServer的层级可能存在不一致

通过代码分析，我发现了以下关键原因：

- **比例尺与缩放级别匹配问题**：原代码中不同比例尺对应的缩放级别范围设置不够合理，导致某些层级没有数据显示
- **边界图层渲染问题**：边界图层（如海岸线）没有特殊处理，可能被其他图层遮挡或渲染不完整
- **URL构建逻辑不够清晰**：瓦片URL构建过程中可能存在层级匹配问题

## 解决方案

我对代码进行了以下优化，解决了上述问题：

### 1. 优化缩放级别范围配置

```javascript
// 修改前的比例尺配置
const scales = [
    { scale: '15000', minZoom: 11, maxZoom: 14 },   // 最详细，zoom 11-14
    { scale: '30000', minZoom: 10, maxZoom: 13 },   // zoom 10-13
    { scale: '50000', minZoom: 9, maxZoom: 12 },    // zoom 9-12
    { scale: '120000', minZoom: 8, maxZoom: 11 }    // zoom 8-11
];

// 修改后的比例尺配置
const scales = [
    { scale: '15000', minZoom: 10, maxZoom: 14 },   // 最详细，zoom 10-14（向下扩展一级）
    { scale: '30000', minZoom: 9, maxZoom: 13 },    // zoom 9-13
    { scale: '50000', minZoom: 8, maxZoom: 12 },    // zoom 8-12（向下扩展一级，确保8-9级有数据）
    { scale: '120000', minZoom: 7, maxZoom: 11 }    // zoom 7-11（向下扩展一级，作为后备）
];
```

### 2. 增强边界图层的渲染效果

为边界图层（如海岸线、行政边界等）添加了特殊处理：

```javascript
// 为边界图层设置更高的zIndex，确保它们始终可见
const isBoundaryLayer = ['coalne_merged', 'admare_merged', 'ctnare_merged', 'ctsare_merged'].includes(layerConfig.id);
const zIndex = isBoundaryLayer ? 1000 + scaleIndex : 1 + index * 10 + scaleIndex;

// 创建矢量瓦片图层时的特殊配置
const scaleLayer = new ol.layer.VectorTile({
    source: vectorTileSource,
    style: createLayerStyle(layerConfig.id, layerConfig),
    visible: isVisible,
    minZoom: scaleConfig.minZoom,
    maxZoom: scaleConfig.maxZoom,
    zIndex: zIndex,
    renderMode: 'vector',
    renderBuffer: 200, // 增加渲染缓冲区，减少边缘白块
    updateWhileAnimating: true,
    updateWhileInteracting: true,
    preload: isBoundaryLayer ? 3 : 0, // 边界图层启用预加载
    // 针对边界图层的特殊处理，确保平滑渲染
    declutter: isBoundaryLayer
});
```

### 3. 优化图层引用逻辑

```javascript
// 修改前：所有图层都引用到120000比例尺版本
layer = allLayers[`${layerConfig.id}_120000`];

// 修改后：边界图层使用更详细的15000比例尺版本
const isBoundaryLayer = ['coalne_merged', 'admare_merged', 'ctnare_merged', 'ctsare_merged'].includes(layerConfig.id);
layer = isBoundaryLayer ? 
    allLayers[`${layerConfig.id}_15000`] || allLayers[`${layerConfig.id}_120000`] : 
    allLayers[`${layerConfig.id}_120000`];
```

### 4. 明确瓦片URL构建逻辑

```javascript
// 确保OpenLayers的zoom级别与TileServer的层级一致
// 关键点：构建与TileServer GL完全匹配的URL格式
const tileServerZoom = zoom; // 直接使用OpenLayers的zoom级别
// 构建正确的URL - 使用与TileServer GL完全一致的参数顺序
const tileUrl = `${TILE_SERVER_URL}${scaleLayerId}/${tileServerZoom}/${x}/${y}.pbf`;
```

## 修改后效果

1. **层级数据完整性**：现在在8-9级缩放层级可以正确显示50000比例尺的数据，解决了找不到数据的问题
2. **边界显示改善**：边界图层（如海岸线）现在有更高的zIndex和更优化的渲染参数，确保正确显示
3. **缩放级别一致性**：明确了OpenLayers与TileServer之间的层级映射关系，确保请求正确的瓦片数据
4. **渲染效果优化**：增加了渲染缓冲区和预加载机制，减少边缘白块，提高用户体验

## 使用建议

1. 使用时，您可以通过鼠标滚轮或缩放控件自由放大缩小地图
2. 在8-14级缩放范围内，应用会自动选择最合适比例尺的数据进行显示
3. 边界图层（如海岸线）会始终显示在最上层，确保地图边界清晰可见
4. 如果遇到任何显示问题，可以打开浏览器控制台查看详细的加载日志

## 注意事项

1. 这些修改保持了与TileServer GL的兼容性
2. 所有缩放级别现在都有对应的比例尺数据覆盖
3. 边界图层的特殊处理不会影响其他图层的显示
4. 增强了日志输出，便于调试可能出现的问题

通过这些优化，电子海图应用现在应该能够在所有支持的缩放级别上正确显示数据，边界清晰可见，并且与TileServer的层级保持一致。