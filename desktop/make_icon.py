"""앱 아이콘 만들기: 사이드바 로고(오렌지 둥근 사각형 + 허브 모양)를 .icns로 저장한다.

사용: .venv/bin/python desktop/make_icon.py  →  desktop/icon.icns
pywebview와 함께 설치된 pyobjc(AppKit)로 그리고, macOS 기본 도구 iconutil로 묶는다.
"""

from __future__ import annotations

import shutil
import subprocess
import tempfile
from pathlib import Path

from AppKit import (
    NSBezierPath,
    NSBitmapImageRep,
    NSColor,
    NSGraphicsContext,
    NSPNGFileType,
)
from Foundation import NSMakeRect, NSMakePoint

HERE = Path(__file__).resolve().parent
CLAUDE_MAIN = (0xD9 / 255, 0x77 / 255, 0x57 / 255)


def draw_png(size: int, out: Path) -> None:
    rep = NSBitmapImageRep.alloc().initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel_(
        None, size, size, 8, 4, True, False, "NSDeviceRGBColorSpace", 0, 0
    )
    ctx = NSGraphicsContext.graphicsContextWithBitmapImageRep_(rep)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.setCurrentContext_(ctx)

    s = size / 1024.0
    # macOS 아이콘 격자: 1024 캔버스 안에 824 크기의 둥근 사각형
    inset = 100 * s
    box = NSMakeRect(inset, inset, size - 2 * inset, size - 2 * inset)
    NSColor.colorWithCalibratedRed_green_blue_alpha_(*CLAUDE_MAIN, 1.0).setFill()
    NSBezierPath.bezierPathWithRoundedRect_xRadius_yRadius_(box, 185 * s, 185 * s).fill()

    # 허브 모양 (24 단위 아이콘을 아이콘 중앙에 확대, y축은 아래에서 위로)
    unit = (size - 2 * inset) / 24.0 * 0.62
    ox = size / 2 - 12 * unit
    oy = size / 2 - 12 * unit

    def p(x: float, y: float):
        return NSMakePoint(ox + x * unit, oy + (24 - y) * unit)

    white = NSColor.whiteColor()
    white.setStroke()
    white.setFill()
    lines = NSBezierPath.bezierPath()
    lines.setLineWidth_(2.0 * unit)
    lines.setLineCapStyle_(1)  # 둥근 끝
    for (x1, y1), (x2, y2) in [((12, 12), (6, 6)), ((12, 12), (18, 6)), ((12, 12), (12, 19))]:
        lines.moveToPoint_(p(x1, y1))
        lines.lineToPoint_(p(x2, y2))
    lines.stroke()

    def circle(cx: float, cy: float, r: float, fill: bool) -> None:
        c = p(cx, cy)
        path = NSBezierPath.bezierPathWithOvalInRect_(NSMakeRect(c.x - r * unit, c.y - r * unit, 2 * r * unit, 2 * r * unit))
        if fill:
            path.fill()
        else:
            NSColor.colorWithCalibratedRed_green_blue_alpha_(*CLAUDE_MAIN, 1.0).setFill()
            path.fill()  # 선 끝을 가리도록 안쪽을 배경색으로 채운다
            path.setLineWidth_(1.8 * unit)
            path.stroke()
            white.setFill()

    circle(12, 12, 2.6, True)
    for cx, cy in [(6, 6), (18, 6), (12, 19)]:
        circle(cx, cy, 2.3, False)

    NSGraphicsContext.restoreGraphicsState()
    data = rep.representationUsingType_properties_(NSPNGFileType, {})
    data.writeToFile_atomically_(str(out), True)


def main() -> None:
    tmp = Path(tempfile.mkdtemp())
    iconset = tmp / "icon.iconset"
    iconset.mkdir()
    for base in (16, 32, 128, 256, 512):
        draw_png(base, iconset / f"icon_{base}x{base}.png")
        draw_png(base * 2, iconset / f"icon_{base}x{base}@2x.png")
    out = HERE / "icon.icns"
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(out)], check=True)
    draw_png(512, HERE / "icon.png")  # 미리보기용
    shutil.rmtree(tmp)
    print(f"만들었습니다: {out}")


if __name__ == "__main__":
    main()
