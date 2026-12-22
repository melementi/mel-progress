#!/usr/bin/env python3
"""Draws the Cozy Desk backdrop on a 320 x 200 pixel grid and writes it as one still SVG.

Usage: python3 cozy-desk.py            writes ../hooks/scenes/cozy-desk.ts
       python3 cozy-desk.py out.png    also writes a preview, 4 screen pixels to a grid pixel
"""
import math, os, random, struct, sys, zlib

W, H, CELL = 320, 200, 5
FLOOR = 152
BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
rnd = random.Random(7)
g = [['#251c26'] * W for _ in range(H)]


def px(x, y, c):
    if 0 <= x < W and 0 <= y < H:
        g[y][x] = c


def box(x, y, w, h, c):
    for j in range(y, y + h):
        for i in range(x, x + w):
            px(i, j, c)


def art(x, y, rows, colors, s=1):
    for j, row in enumerate(rows):
        for i, ch in enumerate(row):
            if ch in colors:
                box(x + i * s, y + j * s, s, s, colors[ch])


# --- the room: wall, warm light from the lamp in dithered rings, floor boards
LAMP = (254, 92)
WALL = ['#251c26', '#2e2129', '#39272c', '#48302f', '#5a3b32']
BOARD = ['#2b1e20', '#352422', '#402b25', '#4e3429', '#5d3e2e']


def light(x, y, reach):
    d = math.hypot(x - LAMP[0], (y - LAMP[1]) * 1.15)
    return max(0.0, 1 - d / reach) ** 1.5 * 4


def shade(x, y, tones, reach):
    # in blocks of two pixels: the light reads softer, and the file is a quarter of the size
    x, y = x // 2 * 2, y // 2 * 2
    v = light(x, y, reach)
    k = int(v)
    if v - k > (BAYER[y // 2 % 4][x // 2 % 4] + 0.5) / 16:
        k += 1
    return tones[min(k, len(tones) - 1)]


for y in range(H):
    for x in range(W):
        if y < FLOOR:
            g[y][x] = shade(x, y, WALL, 185)
        else:
            c = shade(x, y, BOARD, 175)
            row = (y - FLOOR) // 9
            if (y - FLOOR) % 9 == 8 or (x + row * 47) % 96 == 0:
                c = '#1f1619'
            g[y][x] = c
box(0, FLOOR - 4, W, 1, '#4a3230')
box(0, FLOOR - 3, W, 3, '#3a2729')

# --- string of warm bulbs along the top
prev = None
for x in range(W):
    y = int(9 + 9 * math.sin(math.pi * ((x % 80) / 80)))
    px(x, y, '#14100f')
    if x % 16 == 8:
        c = ['#f6c667', '#e98a5b', '#f3dca0'][(x // 16) % 3]
        box(x - 1, y + 1, 3, 1, '#14100f')
        box(x - 1, y + 2, 3, 3, c)
        px(x, y + 5, c)
        px(x - 1, y + 2, '#fff1cf')
        for dx, dy in [(-3, 3), (3, 3), (0, 8), (-2, 6), (2, 6)]:
            px(x + dx, y + dy, '#4d3432')

# --- the window: a snowy night
X, Y, WW, HH = 20, 34, 74, 66
box(X - 4, Y - 4, WW + 8, HH + 8, '#6d4836')
box(X - 4, Y - 4, WW + 8, 1, '#8a5f45')
box(X - 7, Y + HH + 4, WW + 14, 4, '#7d543d')
box(X - 7, Y + HH + 4, WW + 14, 1, '#9b6d4d')
SKY = ['#141b3a', '#1a2447', '#223056', '#2e3d66', '#3d4a73']
for j in range(HH):
    for i in range(WW):
        v = j / HH * 4
        k = int(v) + (1 if v - int(v) > (BAYER[j % 4][i % 4] + 0.5) / 16 else 0)
        px(X + i, Y + j, SKY[min(k, 4)])
for j in range(-7, 8):
    for i in range(-7, 8):
        if i * i + j * j <= 50:
            px(X + 55 + i, Y + 15 + j, '#e9d9ae' if (i, j) not in {(-2, -2), (-3, -2), (2, 3), (3, 3), (2, 2), (-4, 2)} else '#cdb98c')
for i in range(WW):
    a = int(50 + 5 * math.sin(i / 11) + 2 * math.sin(i / 4.3))
    b = int(57 + 4 * math.sin(i / 14 + 2))
    for j in range(a, HH):
        px(X + i, Y + j, '#8593b8' if j < a + 2 else '#66749d')
    for j in range(b, HH):
        px(X + i, Y + j, '#d5dcec' if j < b + 2 else '#a9b5d2')
for tx, ty, n in [(8, 55, 7), (17, 57, 5), (64, 55, 6)]:
    for j in range(n * 2):
        w = j // 2 + (j % 2)
        box(X + tx - w, Y + ty - n * 2 + j, 2 * w + 1, 1, '#24454a' if j % 3 else '#dfe6f2')
for _ in range(58):
    i, j = rnd.randrange(WW), rnd.randrange(HH - 14)
    px(X + i, Y + j, rnd.choice(['#ffffff', '#c9d3ea', '#8e9cc4']))
box(X + WW // 2 - 1, Y, 3, HH, '#6d4836')
box(X, Y + HH // 2 - 1, WW, 3, '#6d4836')
box(X, Y + HH // 2 + 2, WW // 2 - 1, 1, '#c9d3ea')
box(X, Y + HH - 2, WW, 2, '#eef2fa')
# curtains and their rail
box(X - 14, Y - 10, WW + 28, 2, '#a8794f')
for cx, turn in [(X - 13, 0), (X + WW - 1, 1)]:
    for j in range(HH + 14):
        w = 14 - (3 if 34 < j < 44 else 0)
        for i in range(w):
            k = (i + (0 if j < 40 else 1)) % 5
            px(cx + (14 - w if turn else 0) + i, Y - 8 + j, ['#7e3b3b', '#8f4642', '#a0524a', '#8f4642', '#6c3134'][k])
    box(cx + (3 if turn else 0), Y + 30, 11, 2, '#d9a55b')

# --- low bookshelf under the window, with plant, clock and books
SX, SY, SW = 12, 118, 92
box(SX, SY, SW, 34, '#3b2624')
box(SX - 2, SY - 3, SW + 4, 3, '#8a5c40')
box(SX - 2, SY - 3, SW + 4, 1, '#a87351')
box(SX, SY, 2, 34, '#6d4633')
box(SX + SW - 2, SY, 2, 34, '#6d4633')
box(SX + SW // 2 - 1, SY, 2, 34, '#6d4633')
box(SX, SY + 32, SW, 2, '#6d4633')
SPINES = ['#b5533f', '#d9a55b', '#4f7a74', '#8c6a9a', '#c98a62', '#55688f', '#a34a4f', '#7d8f5a', '#e0c08a']
for side in (0, 1):
    x = SX + 4 + side * 45
    end = x + 38
    while x < end - 3:
        w = rnd.choice([3, 4, 4, 5])
        if x + w > end:
            break
        h = rnd.randrange(20, 28)
        c = rnd.choice(SPINES)
        box(x, SY + 32 - h, w, h, c)
        box(x + 1, SY + 32 - h + 4, w - 2, 1, '#f0dfb8')
        box(x + w - 1, SY + 32 - h, 1, h, '#2a1b1c')
        x += w
        if rnd.random() < 0.12:
            x += 3
# plant
box(22, 104, 13, 11, '#c0694a')
box(22, 104, 13, 2, '#d98563')
box(33, 106, 2, 9, '#9a4f38')
for lx, ly in [(28, 103), (25, 99), (31, 98), (22, 96), (34, 95), (28, 93), (20, 101), (36, 101), (25, 91), (32, 90)]:
    box(lx - 2, ly - 1, 5, 3, '#5d8a5c')
    box(lx - 1, ly - 2, 3, 1, '#79a86c')
    px(lx + 2, ly + 1, '#40664a')
# small clock
box(78, 103, 14, 12, '#8a5c40')
box(80, 105, 10, 8, '#f3e3bd')
box(84, 106, 1, 4, '#3b2624')
box(85, 109, 3, 1, '#3b2624')

# --- rug
for y in range(170, 196):
    for x in range(70, 250):
        d = ((x - 160) / 88) ** 2 + ((y - 183) / 12.5) ** 2
        if d <= 1:
            px(x - 8, y, '#e0b27a' if d > 0.88 else '#93474a' if d > 0.7 else '#d58a63' if d > 0.6 else '#7a3a42')

# --- the desk
DX, DY, DW = 194, 134, 122
box(DX + 4, DY + 5, 5, 46, '#5b3a2b')
box(DX + DW - 9, DY + 5, 5, 46, '#5b3a2b')
box(DX + DW - 40, DY + 5, 31, 20, '#6b4532')
box(DX + DW - 38, DY + 7, 27, 7, '#7d543d')
box(DX + DW - 38, DY + 16, 27, 7, '#7d543d')
box(DX + DW - 26, DY + 10, 4, 1, '#e0b27a')
box(DX + DW - 26, DY + 19, 4, 1, '#e0b27a')
box(DX - 2, DY, DW + 4, 5, '#a06d49')
box(DX - 2, DY, DW + 4, 1, '#d09a68')
box(DX - 2, DY + 4, DW + 4, 1, '#6f4a34')
box(DX + 9, DY + 49, DW - 18, 2, '#2a1b1c')

# monitor with a terminal
# the helper stands at the right, where the desktop's panels leave the picture clear
MX, MY = 200, 96
box(MX, MY, 40, 30, '#cdbb9d')
box(MX, MY, 40, 1, '#ece0c6')
box(MX + 38, MY + 1, 2, 29, '#a08f75')
box(MX, MY + 28, 40, 2, '#a08f75')
box(MX + 3, MY + 3, 33, 22, '#17141c')
box(MX + 15, MY + 30, 10, 4, '#a08f75')
box(MX + 10, MY + 34, 20, 4, '#cdbb9d')
box(MX + 10, MY + 37, 20, 1, '#a08f75')
art(MX + 6, MY + 6, ['a..', '.a.', 'a..'], {'a': '#d97757'})
for row, bits in enumerate([[(5, 11, '#f0dfb8')], [(1, 6, '#7fb08a'), (9, 14, '#8d8798')], [(1, 3, '#8d8798'), (6, 9, '#d9a55b'), (17, 6, '#8d8798')], [(1, 12, '#7f9bc9')], [(1, 9, '#8d8798'), (12, 7, '#7fb08a')]]):
    for off, n, c in bits:
        box(MX + 5 + off, MY + 7 + row * 3, n, 1, c)
box(MX + 6, MY + 22, 2, 2, '#d97757')
box(MX + 33, MY + 26, 2, 1, '#7fd08a')

# the lamp
box(247, 131, 16, 3, '#33444a')
box(254, 104, 2, 27, '#4a6067')
art(243, 88, ['......aaaaaaaaaaaa......', '.....abbbbbbbbbbbba.....', '....abbbbbbbbbbbbbba....', '...abbbbbbbbbbbbbbbba...', '..abbbbbbbbbbbbbbbbbba..', '.abbbbbbbbbbbbbbbbbbbba.'], {'a': '#f7d588', 'b': '#f2b75c'})
for j in range(6, 16):
    box(243, 88 + j, 24, 1, '#f2b75c' if j < 14 else '#ffe9b0')
box(243, 94, 2, 10, '#f7d588')
box(265, 94, 2, 10, '#d99a48')

# Claude Code's little helper, sitting on the desk in a scarf
CX, CY, U = 267, 107, 3
BODY, DARK, LITE = '#d97757', '#b85c40', '#eb9474'
box(CX + 2 * U - 1, CY, 10 * U - 4, 7 * U, BODY)
box(CX + 2 * U - 1, CY, 10 * U - 4, 1, LITE)
box(CX, CY + 3 * U, 14 * U - 6, 2 * U, BODY)
box(CX, CY + 3 * U, 5, 1, LITE)
box(CX, CY + 5 * U - 1, 5, 1, DARK)
box(CX + 31, CY + 5 * U - 1, 5, 1, DARK)
for lx in (6, 12, 21, 27):
    box(CX + lx, CY + 7 * U, 3, 2 * U, BODY)
    box(CX + lx + 2, CY + 7 * U, 1, 2 * U, DARK)
box(CX + 29, CY + 1, 2, 7 * U - 1, DARK)
box(CX + 11, CY + 6, 3, 6, '#1d1416')
box(CX + 22, CY + 6, 3, 6, '#1d1416')
box(CX + 8, CY + 11, 2, 1, '#ee9f86')
box(CX + 26, CY + 11, 2, 1, '#ee9f86')
box(CX + 4, CY + 15, 28, 4, '#4f7a74')
box(CX + 4, CY + 15, 28, 1, '#6c9b93')
for i in range(6, 32, 5):
    box(CX + i, CY + 16, 2, 3, '#e8d9b4')
box(CX + 8, CY + 19, 5, 7, '#4f7a74')
box(CX + 8, CY + 22, 5, 1, '#e8d9b4')
for i in (8, 10, 12):
    px(CX + i, CY + 26, '#6c9b93')

# a mug of something hot, on the desk's near end, and its steam
box(304, 125, 9, 9, '#e8d9b4')
box(304, 125, 9, 1, '#6b4532')
box(311, 126, 2, 8, '#c4b18c')
art(313, 127, ['aa.', '..a', '..a', 'aa.'], {'a': '#c4b18c'})
box(306, 129, 3, 2, '#d97757')
for x, y in [(304, 122), (305, 121), (305, 120), (304, 119), (303, 118), (303, 117), (304, 116), (307, 121), (308, 120), (308, 119), (307, 118)]:
    px(x + 3, y, '#a58d84')

# a framed sun on the wall between window and desk
box(146, 46, 30, 24, '#8a5c40')
box(148, 48, 26, 20, '#3b2d3a')
for j in range(48, 68):
    for i in range(148, 174):
        d = math.hypot(i - 161, j - 60)
        if d < 6 and j < 62:
            px(i, j, '#e98a5b')
        if j >= 62:
            px(i, j, '#4f7a74' if (i + j) % 5 else '#6c9b93')


def write_png(path, s=4):
    raw = b''
    for row in g:
        line = b'\0' + b''.join(bytes(int(c[k:k + 2], 16) for k in (1, 3, 5)) * s for c in row)
        raw += line * s
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', W * s, H * s, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def write_scene(path):
    """One path a colour, each row's runs relative to the last, over the commonest colour as the ground."""
    count = {}
    for row in g:
        for c in row:
            count[c] = count.get(c, 0) + 1
    ground = max(count, key=count.get)
    paths = {}
    for y, row in enumerate(g):
        x = 0
        while x < W:
            e = x
            while e < W and row[e] == row[x]:
                e += 1
            if row[x] != ground:
                paths.setdefault(row[x], []).append((x, y, e - x))
            x = e
    out = []
    for c, runs in sorted(paths.items(), key=lambda kv: -count[kv[0]]):
        d, cx, cy = '', 0, 0
        for x, y, n in runs:
            d += f'm{x - cx} {y - cy}h{n}'
            cx, cy = x + n, y
        out.append(f'<path stroke="{c}" d="M0 .5{d}"/>')
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMaxYMid slice" shape-rendering="crispEdges">'
           f'<rect width="{W}" height="{H}" fill="{ground}"/><g fill="none" stroke-width="1.02">{"".join(out)}</g></svg>')
    head = ('// Cozy Desk: a lamplit room on a snowy night, with Claude Code\'s little helper at the terminal. Pixel art, still.\n'
            '// Written by art/cozy-desk.py: change the drawing there and run it again.\n\n')
    open(path, 'w').write(head + "const SVG =\n  '" + svg + "'\n\nexport const cozyDeskSvg = (): string => SVG\n")
    print('scene', len(svg), 'characters,', len(paths) + 1, 'colours')


here = os.path.dirname(os.path.abspath(__file__))
write_scene(os.path.join(here, '..', 'hooks', 'scenes', 'cozy-desk.ts'))
if len(sys.argv) > 1:
    write_png(sys.argv[1])
