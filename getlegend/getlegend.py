
from pathlib import Path
import sys

try:
    import cv2  # type: ignore
except Exception:  # pragma: no cover
    cv2 = None

from PIL import Image
import numpy as np


IMAGE_FILENAME = "legend_00001(1)(1).png"
OUTPUT_DIRNAME = "legend_output6"

# Heuristic parameters
MIN_COMPONENT_AREA = 50      # ignore tiny noise blobs (降低以捕获小图标)
DILATE_ITERATIONS = 1        # merge parts of a symbol; keep small to avoid over-merge
DILATE_KERNEL_SIZE = 3       # 3x3 kernel
PADDING_PIXELS = 5           # add border around crops (增大padding确保不切边)


def load_image_rgba(img_path: Path) -> np.ndarray:
    img = Image.open(img_path).convert("RGBA")
    return np.asarray(img)


def build_foreground_mask(rgba: np.ndarray) -> np.ndarray:
    # If alpha exists, prefer alpha>0; otherwise threshold on brightness
    alpha = rgba[:, :, 3]
    rgb = rgba[:, :, :3]
    # Foreground if visible (alpha) or bright enough on black background
    gray = (0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]).astype(np.uint8)
    # 降低阈值以捕获淡色/半透明图标（特别是第一行）
    mask_alpha = alpha > 5
    mask_brightness = gray > 8
    mask = (mask_alpha | mask_brightness).astype(np.uint8) * 255
    return mask


def sort_boxes_reading_order(boxes):
    # boxes: list of (x, y, w, h)
    # sort by y (top to bottom) with tolerance for the same row, then by x
    if not boxes:
        return []
    boxes = list(boxes)
    
    # 先按y坐标排序，确保从最顶部开始处理
    boxes.sort(key=lambda b: (b[1], b[0]))  # 先y后x
    
    # compute row grouping by y using a tolerance proportional to median height
    heights = [h for (_, y, _, h) in boxes]
    if not heights:
        return boxes
    
    # 使用更宽容的容差，但不能太大以免把不同行合并
    median_h = np.median(heights)
    tol = max(10, int(median_h * 0.6))
    
    rows = []
    for b in boxes:
        placed = False
        # 尝试放入已有的行（y坐标相近）
        for row in rows:
            # 使用行中最小的y作为参考（行的顶部）
            row_min_y = min(box[1] for box in row)
            if abs(b[1] - row_min_y) <= tol:
                row.append(b)
                placed = True
                break
        if not placed:
            # 创建新行
            rows.append([b])
    
    # 确保行按y排序（从上到下）
    rows.sort(key=lambda row: min(box[1] for box in row))
    
    # 每行内按x坐标排序（从左到右）
    for row in rows:
        row.sort(key=lambda b: b[0])
    
    # 展平：逐行从左到右、从上到下输出
    ordered = [b for row in rows for b in row]
    return ordered


def extract_with_opencv(mask: np.ndarray):
    kernel = np.ones((DILATE_KERNEL_SIZE, DILATE_KERNEL_SIZE), dtype=np.uint8)
    if DILATE_ITERATIONS > 0:
        mask = cv2.dilate(mask, kernel, iterations=DILATE_ITERATIONS)
    # Remove tiny noise via opening-then-closing lightly
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel, iterations=1)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel, iterations=1)

    # Find connected components via contours
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes = []
    for cnt in contours:
        x, y, w, h = cv2.boundingRect(cnt)
        if w * h >= MIN_COMPONENT_AREA:
            boxes.append((x, y, w, h))
    return sort_boxes_reading_order(boxes)


def extract_with_numpy(mask: np.ndarray):
    # Fallback simple connected-component labeling (4-neighborhood BFS)
    # Expect slower than OpenCV, but avoids extra dependency.
    h, w = mask.shape
    visited = np.zeros_like(mask, dtype=bool)
    boxes = []
    for y0 in range(h):
        for x0 in range(w):
            if mask[y0, x0] == 0 or visited[y0, x0]:
                continue
            # BFS
            q = [(x0, y0)]
            visited[y0, x0] = True
            minx = maxx = x0
            miny = maxy = y0
            area = 0
            while q:
                x, y = q.pop()
                area += 1
                if x < minx: minx = x
                if x > maxx: maxx = x
                if y < miny: miny = y
                if y > maxy: maxy = y
                for dx, dy in ((1,0),(-1,0),(0,1),(0,-1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and not visited[ny, nx] and mask[ny, nx] != 0:
                        visited[ny, nx] = True
                        q.append((nx, ny))
            if area >= MIN_COMPONENT_AREA:
                boxes.append((minx, miny, maxx - minx + 1, maxy - miny + 1))
    return sort_boxes_reading_order(boxes)


def save_crops(rgba: np.ndarray, boxes, out_dir: Path) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    count = 0
    h, w, _ = rgba.shape
    for idx, (x, y, bw, bh) in enumerate(boxes, start=1):
        # 添加padding，确保边缘图标（特别是第一行）不被切掉
        x0 = max(0, x - PADDING_PIXELS)
        y0 = max(0, y - PADDING_PIXELS)
        x1 = min(w, x + bw + PADDING_PIXELS)
        y1 = min(h, y + bh + PADDING_PIXELS)
        crop = rgba[y0:y1, x0:x1, :]
        # 确保裁剪区域有效（避免空图）
        if crop.shape[0] > 0 and crop.shape[1] > 0:
            out_path = out_dir / f"legend_{idx:04d}.png"
            Image.fromarray(crop).save(out_path)
            count += 1
    return count


def main() -> int:
    script_dir = Path(__file__).resolve().parent
    img_path = script_dir / IMAGE_FILENAME
    if not img_path.exists():
        print(f"Input not found: {img_path}")
        return 1

    rgba = load_image_rgba(img_path)
    print(f"Image size: {rgba.shape[1]}x{rgba.shape[0]}")
    
    mask = build_foreground_mask(rgba)

    if cv2 is not None:
        boxes = extract_with_opencv(mask)
    else:
        boxes = extract_with_numpy((mask > 0).astype(np.uint8))

    if not boxes:
        print("No symbols detected!")
        return 1
    
    # 调试：显示前10个框的位置（按提取顺序）
    print(f"\nDetected {len(boxes)} symbols")
    print("First 10 boxes (x, y, w, h):")
    for i, (x, y, w, h) in enumerate(boxes[:10], 1):
        print(f"  {i:2d}. x={x:4d}, y={y:4d}, w={w:3d}, h={h:3d}")
    
    # 找出y坐标最小的（最顶部的）
    min_y_box = min(boxes, key=lambda b: b[1])
    print(f"\nTopmost box: x={min_y_box[0]}, y={min_y_box[1]}, w={min_y_box[2]}, h={min_y_box[3]}")

    out_dir = script_dir / OUTPUT_DIRNAME
    count = save_crops(rgba, boxes, out_dir)

    print(f"\nExtracted {count} symbols to: {out_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())


