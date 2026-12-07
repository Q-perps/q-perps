# Procedural PCB trace texture (original, not from the banner): 45/90-degree buses with vias and pads.
# python3 pcb_svg.py out.svg [seed] [mode]   mode: color (teal board + gold copper) | mask (white copper on black)
import random, sys
out = sys.argv[1]; seed = int(sys.argv[2]) if len(sys.argv) > 2 else 7; mode = sys.argv[3] if len(sys.argv) > 3 else 'color'
random.seed(seed)
W = H = 2048
G = 16  # routing grid
board, copper, via_hole = ('#062a2b', '#c9b48e', '#031819') if mode == 'color' else ('#000', '#fff', '#000')
parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}"><rect width="{W}" height="{H}" fill="{board}"/>']
if mode == 'color':
    # faint solder-mask texture
    for _ in range(900):
        x, y = random.randrange(W), random.randrange(H)
        parts.append(f'<circle cx="{x}" cy="{y}" r="{random.uniform(1,3):.1f}" fill="#0a3536" opacity="0.6"/>')
dirs = [(1,0),(1,1),(0,1),(-1,1),(-1,0),(-1,-1),(0,-1),(1,-1)]
def bus(x, y, d, n, length):
    # n parallel traces that turn by 45 degrees together
    pts = [[(x + i * G * -dirs[d][1] if dirs[d][0] else x + i * G, y + i * G * dirs[d][0] if dirs[d][0] else y)] for i in range(n)]
    cx, cy, cd = x, y, d
    for _ in range(length):
        seg = random.randint(4, 18)
        dx, dy = dirs[cd]
        for p in pts:
            lx, ly = p[-1]; p.append((lx + dx * G * seg, ly + dy * G * seg))
        cd = (cd + random.choice([-1, 1, 0, 0])) % 8
    w = random.choice([3, 4, 4, 6])
    for p in pts:
        d_ = 'M' + ' L'.join(f'{a:.0f} {b:.0f}' for a, b in p)
        parts.append(f'<path d="{d_}" fill="none" stroke="{copper}" stroke-width="{w}" stroke-linejoin="round" stroke-linecap="round"/>')
        ex, ey = p[-1]
        parts.append(f'<circle cx="{ex:.0f}" cy="{ey:.0f}" r="{w*1.9:.0f}" fill="{copper}"/><circle cx="{ex:.0f}" cy="{ey:.0f}" r="{w*0.8:.0f}" fill="{via_hole}"/>')
for _ in range(46):
    bus(random.randrange(0, W, G), random.randrange(0, H, G), random.randrange(8), random.randint(2, 9), random.randint(2, 5))
# loose vias and pad rows
for _ in range(160):
    x, y = random.randrange(0, W, G), random.randrange(0, H, G)
    parts.append(f'<circle cx="{x}" cy="{y}" r="7" fill="{copper}"/><circle cx="{x}" cy="{y}" r="3" fill="{via_hole}"/>')
for _ in range(10):
    x, y = random.randrange(100, W - 300, G), random.randrange(100, H - 100, G)
    for i in range(random.randint(6, 16)):
        parts.append(f'<rect x="{x + i * 22}" y="{y}" width="12" height="34" rx="2" fill="{copper}"/>')
parts.append('</svg>')
open(out, 'w').write('\n'.join(parts))
