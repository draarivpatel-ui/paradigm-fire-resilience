#!/usr/bin/env python3
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs' / 'og-preview.png'
W, H = 1200, 630
S = 2

INK = '#14241f'
PANEL = '#1c332c'
PAPER = '#f6f1e6'
MUTED = '#b9c7bd'
LINE = '#486258'
EMBER = '#c75522'
EMBER_DARK = '#9c2f24'
GOLD = '#d7a33a'
SAFE = '#75b2cd'
PINE = '#5da36f'


def load_font(size, bold=False):
    candidates = [
        '/System/Library/Fonts/Supplemental/Arial Bold.ttf' if bold else '/System/Library/Fonts/Supplemental/Arial.ttf',
        '/System/Library/Fonts/HelveticaNeue.ttc',
        '/System/Library/Fonts/Helvetica.ttc',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
        '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf',
    ]
    for candidate in candidates:
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    raise RuntimeError('No TrueType sans-serif font found; install Arial, DejaVu Sans, or Liberation Sans')


def box(values):
    return tuple(int(round(value * S)) for value in values)


def point(x, y):
    return int(round(x * S)), int(round(y * S))


def build():
    img = Image.new('RGB', (W * S, H * S), INK)
    draw = ImageDraw.Draw(img, 'RGBA')

    title_font = load_font(86 * S, True)
    label_font = load_font(19 * S, True)
    small_font = load_font(17 * S)
    tiny_font = load_font(14 * S, True)
    bottom_font = load_font(23 * S, True)

    for x in range(0, W + 1, 40):
        draw.line([point(x, 0), point(x, H)], fill=(246, 241, 230, 9), width=max(1, S))
    for y in range(0, H + 1, 40):
        draw.line([point(0, y), point(W, y)], fill=(246, 241, 230, 8), width=max(1, S))

    draw.text(point(64, 64), 'EmberReady', font=title_font, fill=PAPER)
    draw.line([point(64, 178), point(392, 178)], fill=EMBER, width=5 * S)

    floor_box = box((64, 218, 566, 548))
    yard_box = box((614, 218, 1136, 548))
    for bounds in (floor_box, yard_box):
        draw.rounded_rectangle(bounds, radius=18 * S, fill=PANEL, outline=(246, 241, 230, 48), width=2 * S)

    def floor_rect(x, y, w, h, fill, outline):
        draw.rounded_rectangle(box((x, y, x + w, y + h)), radius=5 * S, fill=fill, outline=outline, width=2 * S)

    floor_rect(112, 260, 118, 92, (232, 223, 207, 24), LINE)
    floor_rect(112, 382, 118, 96, (232, 223, 207, 24), LINE)
    floor_rect(270, 260, 142, 116, (232, 223, 207, 24), LINE)
    floor_rect(270, 410, 84, 76, (232, 223, 207, 24), LINE)
    floor_rect(414, 374, 104, 108, (156, 47, 36, 126), '#e98f69')

    plume_cells = [
        (446, 398, 116, 76, 58),
        (432, 386, 152, 102, 42),
        (414, 370, 198, 138, 28),
        (388, 342, 250, 184, 18),
    ]
    for cx, cy, ew, eh, alpha in plume_cells:
        draw.ellipse(box((cx - ew / 2, cy - eh / 2, cx + ew / 2, cy + eh / 2)), fill=(199, 85, 34, alpha))

    routes = [
        [(151, 306), (248, 306), (326, 260), (514, 260)],
        [(151, 430), (234, 430), (286, 486), (326, 516)],
        [(340, 318), (514, 318)],
    ]
    for route in routes:
        draw.line([point(x, y) for x, y in route], fill=SAFE, width=4 * S, joint='curve')
    blocked = [(466, 428), (424, 468), (358, 506), (326, 516)]
    draw.line([point(x, y) for x, y in blocked], fill='#e05a3a', width=3 * S)

    for x, y in [(514, 260), (326, 516), (514, 318)]:
        draw.ellipse(box((x - 8, y - 8, x + 8, y + 8)), outline=SAFE, width=3 * S)
        draw.line([point(x, y - 9), point(x, y + 9)], fill=SAFE, width=2 * S)
    for x, y in [(151, 306), (151, 430), (340, 318)]:
        draw.ellipse(box((x - 7, y - 7, x + 7, y + 7)), fill=GOLD)

    draw.text(point(116, 268), 'Bedroom', font=tiny_font, fill=PAPER)
    draw.text(point(293, 306), 'Living', font=tiny_font, fill=PAPER)
    draw.text(point(439, 418), 'Kitchen', font=tiny_font, fill='#ffd6bd')
    draw.text(point(80, 230), 'Evacuation routes', font=label_font, fill=PAPER)

    draw.text(point(640, 230), 'Home ignition zones', font=label_font, fill=PAPER)
    cx, cy = 875, 392
    zone_colors = ['#c75522', '#d7a33a', '#8f7734']
    for index, size in enumerate([86, 164, 250]):
        draw.rounded_rectangle(box((cx - size, cy - size * [0.62, 0.58, 0.50][index], cx + size, cy + size * [0.62, 0.58, 0.50][index])), radius=18 * S, outline=zone_colors[index], width=3 * S)
    draw.rounded_rectangle(box((cx - 55, cy - 38, cx + 55, cy + 38)), radius=6 * S, fill=(246, 241, 230, 34), outline=PAPER, width=2 * S)
    draw.text(point(cx - 31, cy - 12), 'Home', font=tiny_font, fill=PAPER)

    fuels = [
        (705, 320, 10, PINE), (740, 454, 13, PINE), (1015, 326, 12, PINE),
        (1018, 462, 11, EMBER), (785, 300, 8, GOLD), (956, 486, 8, GOLD),
    ]
    for x, y, r, color in fuels:
        draw.ellipse(box((x - r, y - r, x + r, y + r)), fill=color)

    arrow_y = 514
    draw.line([point(720, arrow_y), point(1008, arrow_y)], fill=SAFE, width=4 * S)
    draw.polygon([point(1008, arrow_y), point(984, arrow_y - 12), point(984, arrow_y + 12)], fill=SAFE)
    draw.text(point(724, 476), 'Wind', font=small_font, fill=SAFE)
    draw.text(point(840, 341), 'Zone 0', font=tiny_font, fill='#e98f69')
    draw.text(point(718, 300), 'Zone 1', font=tiny_font, fill=GOLD)
    draw.text(point(650, 274), 'Zone 2', font=tiny_font, fill='#b8a65a')

    draw.line([point(64, 578), point(1136, 578)], fill=(246, 241, 230, 42), width=2 * S)
    draw.text(point(64, 590), 'Synthetic data only', font=bottom_font, fill=PAPER)
    url = 'aariv.xyz/paradigm-fire-resilience'
    url_width = draw.textlength(url, font=bottom_font) / S
    draw.text(point(1136 - url_width, 590), url, font=bottom_font, fill=SAFE)

    img = img.resize((W, H), Image.Resampling.LANCZOS)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT, 'PNG', optimize=True)
    return OUT


if __name__ == '__main__':
    print(build())
