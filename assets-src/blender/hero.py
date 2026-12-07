# Q-Perps hero assets, rebuilt in 3D after the brand banner and logo (nothing is copied from the banner).
#   blender -b --factory-startup -P hero.py -- <out_dir> <mode> [samples] [size]
#   mode: sculpture  marble Q cut on the diagonal, lower half a circuit board, marble candles behind (alpha)
#         board      circuit board at a grazing angle with depth of field (background plate)
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1 :]
OUT = argv[0]
MODE = argv[1] if len(argv) > 1 else 'sculpture'
SAMPLES = int(argv[2]) if len(argv) > 2 else 96
SIZE = int(argv[3]) if len(argv) > 3 else 1600
HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(HERE, 'tex')

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.samples = SAMPLES
sc.cycles.use_denoising = True
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    sc.cycles.device = 'GPU'
except Exception as e:  # CPU fallback
    print('GPU not available:', e)
sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = 'AgX - Medium High Contrast'


def mat_marble(name='marble'):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    n = nt.nodes
    bsdf = n['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = 0.22
    bsdf.inputs['Subsurface Weight'].default_value = 0.15
    bsdf.inputs['Subsurface Radius'].default_value = (0.6, 0.5, 0.4)
    bsdf.inputs['Coat Weight'].default_value = 0.25
    tc = n.new('ShaderNodeTexCoord')
    noise = n.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 2.4
    noise.inputs['Detail'].default_value = 12
    noise.inputs['Distortion'].default_value = 3.2
    wave = n.new('ShaderNodeTexWave')
    wave.inputs['Scale'].default_value = 0.9
    wave.inputs['Distortion'].default_value = 9
    wave.inputs['Detail'].default_value = 8
    nt.links.new(tc.outputs['Object'], noise.inputs['Vector'])
    nt.links.new(noise.outputs['Color'], wave.inputs['Vector'])
    ramp = n.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.48, 0.46, 0.44, 1)
    ramp.color_ramp.elements[1].position = 0.22
    ramp.color_ramp.elements[1].color = (0.93, 0.90, 0.86, 1)
    nt.links.new(wave.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bump = n.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.04
    nt.links.new(wave.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return m


def mat_board(scale=1.0, glow=4.0, box=False):
    """Teal solder mask, copper traces from the texture, the traces glow in the accent green."""
    m = bpy.data.materials.new('board')
    m.use_nodes = True
    nt = m.node_tree
    n = nt.nodes
    bsdf = n['Principled BSDF']
    tc = n.new('ShaderNodeTexCoord')
    mp = n.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (scale, scale, scale)
    nt.links.new(tc.outputs['Object' if box else 'UV'], mp.inputs['Vector'])
    col = n.new('ShaderNodeTexImage')
    col.image = bpy.data.images.load(os.path.join(TEX, 'pcb_color.png'))
    col.interpolation = 'Cubic'
    msk = n.new('ShaderNodeTexImage')
    msk.image = bpy.data.images.load(os.path.join(TEX, 'pcb_mask.png'))
    msk.image.colorspace_settings.name = 'Non-Color'
    for t in (col, msk):
        nt.links.new(mp.outputs['Vector'], t.inputs['Vector'])
        if box:
            t.projection = 'BOX'
            t.projection_blend = 0.15
    nt.links.new(col.outputs['Color'], bsdf.inputs['Base Color'])
    # copper is metallic and smooth, mask is satin
    mr = n.new('ShaderNodeMapRange')
    mr.inputs['To Min'].default_value = 0.55
    mr.inputs['To Max'].default_value = 0.18
    nt.links.new(msk.outputs['Color'], mr.inputs['Value'])
    nt.links.new(mr.outputs['Result'], bsdf.inputs['Roughness'])
    nt.links.new(msk.outputs['Color'], bsdf.inputs['Metallic'])
    bsdf.inputs['Emission Color'].default_value = (0.30, 0.95, 0.35, 1)
    em = n.new('ShaderNodeMath')
    em.operation = 'MULTIPLY'
    em.inputs[1].default_value = glow
    nt.links.new(msk.outputs['Color'], em.inputs[0])
    nt.links.new(em.outputs['Value'], bsdf.inputs['Emission Strength'])
    bump = n.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.25
    bump.inputs['Distance'].default_value = 0.002
    nt.links.new(msk.outputs['Color'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return m


def only(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def boolean(target, cutter, op):
    mod = target.modifiers.new('b', 'BOOLEAN')
    mod.operation = op
    mod.object = cutter
    mod.solver = 'EXACT'
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=mod.name)


def build_q(depth=0.55):
    """Heavy geometric Q: thick ring plus a slanted tail, extruded."""
    bpy.ops.mesh.primitive_cylinder_add(vertices=160, radius=1.0, depth=depth)
    q = bpy.context.object
    bpy.ops.mesh.primitive_cylinder_add(vertices=160, radius=0.52, depth=depth * 2)
    hole = bpy.context.object
    boolean(q, hole, 'DIFFERENCE')
    bpy.data.objects.remove(hole)
    bpy.ops.mesh.primitive_cube_add(size=1)
    tail = bpy.context.object
    tail.scale = (0.30, 0.95, depth)
    tail.location = (0.52, -0.62, 0)
    tail.rotation_euler = (0, 0, math.radians(36))
    only(tail)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    boolean(q, tail, 'UNION')
    bpy.data.objects.remove(tail)
    # stand it up: ring in the XZ plane, facing -Y (camera)
    q.rotation_euler = (math.radians(90), 0, 0)
    only(q)
    bpy.ops.object.transform_apply(rotation=True)
    return q


def split_diagonal(q, angle_deg=27, offset=(0.0, 0.0, 0.0)):
    """Cut the Q by a slanted plane: upper part stays, lower part slides along the cut like the logo."""
    lower = q.copy()
    lower.data = q.data.copy()
    bpy.context.collection.objects.link(lower)
    rot = Matrix.Rotation(math.radians(-angle_deg), 3, 'Y')
    bpy.ops.mesh.primitive_cube_add(size=8, location=rot @ Vector((0, 0, -4.0)))
    half = bpy.context.object
    half.rotation_euler = (0, math.radians(-angle_deg), 0)
    bpy.context.view_layer.update()
    boolean(q, half, 'DIFFERENCE')
    boolean(lower, half, 'INTERSECT')
    bpy.data.objects.remove(half)
    lower.location = offset
    return q, lower


def bevel(obj, w=0.018):
    mod = obj.modifiers.new('bv', 'BEVEL')
    mod.width = w
    mod.segments = 3
    mod.limit_method = 'ANGLE'
    obj.modifiers.new('ws', 'WEIGHTED_NORMAL')
    for p in obj.data.polygons:
        p.use_smooth = True


def uv_box(obj):
    bpy.context.view_layer.objects.active = obj
    for o in bpy.context.selected_objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.cube_project(cube_size=1.6)
    bpy.ops.object.mode_set(mode='OBJECT')


def candle(x, z, body, wick_up, wick_dn, w=0.11, depth=0.11, mat=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, 0, z))
    b = bpy.context.object
    b.scale = (w, depth, body)
    bpy.ops.object.transform_apply(scale=True)
    bevel(b, 0.006)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.008, depth=body + wick_up + wick_dn,
                                        location=(x, 0, z + (wick_up - wick_dn) / 2))
    wk = bpy.context.object
    for o in (b, wk):
        o.data.materials.append(mat)
    return b, wk


def area(name, loc, rot, size, energy, color):
    bpy.ops.object.light_add(type='AREA', location=loc, rotation=rot)
    l = bpy.context.object
    l.name = name
    l.data.size = size
    l.data.energy = energy
    l.data.color = color
    return l


def camera(loc, look, lens, dof_target=None, fstop=2.8):
    bpy.ops.object.camera_add(location=loc)
    cam = bpy.context.object
    d = Vector(look) - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = lens
    if dof_target is not None:
        cam.data.dof.use_dof = True
        cam.data.dof.focus_distance = (Vector(dof_target) - cam.location).length
        cam.data.dof.aperture_fstop = fstop
    sc.camera = cam
    return cam


world = bpy.data.worlds.new('w')
sc.world = world
world.use_nodes = True
bg = world.node_tree.nodes['Background']

if MODE == 'sculpture':
    sc.render.film_transparent = True
    sc.render.resolution_x = SIZE
    sc.render.resolution_y = int(SIZE * 1.1)
    bg.inputs['Color'].default_value = (0.012, 0.016, 0.015, 1)
    bg.inputs['Strength'].default_value = 1.0
    marble = mat_marble()
    board = mat_board(scale=0.7, glow=2.6, box=True)

    q = build_q()
    upper, lower = split_diagonal(q, angle_deg=27, offset=(0.16, -0.10, -0.08))
    for o in (upper, lower):
        uv_box(o)
        bevel(o)
    for o, m in ((upper, marble), (lower, board)):
        o.data.materials.clear()  # booleans leave empty slots that win over an appended material
        o.data.materials.append(m)
        for poly in o.data.polygons:
            poly.material_index = 0
    for o in (upper, lower):
        o.rotation_euler = (0, 0, math.radians(-24))

    # a real candlestick chart behind the Q: seeded OHLC random walk trending up into the cut.
    # Up candles are white marble, down candles black marble; every candle opens at the previous close.
    import random

    rnd = random.Random(11)
    n = 17
    o = 0.0
    ohlc = []
    for i in range(n):
        c = o + rnd.gauss(0.09, 0.26)
        h = max(o, c) + abs(rnd.gauss(0, 0.1)) + 0.04
        lo = min(o, c) - abs(rnd.gauss(0, 0.1)) - 0.04
        ohlc.append((o, h, lo, c))
        o = c
    lo_all = min(x[2] for x in ohlc)
    hi_all = max(x[1] for x in ohlc)
    z0, z1 = -1.55, 1.45
    zmap = lambda v: z0 + (v - lo_all) / (hi_all - lo_all) * (z1 - z0)
    white = mat_marble('marble_up')
    black = mat_marble('marble_down')
    for node in black.node_tree.nodes:
        if node.type == 'VALTORGB':
            node.color_ramp.elements[0].color = (0.30, 0.30, 0.29, 1)
            node.color_ramp.elements[1].color = (0.075, 0.08, 0.078, 1)
    black.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.12
    x0, x1 = -2.0, 1.95
    for i, (op, hi, lo, cl) in enumerate(ohlc):
        x = x0 + (x1 - x0) * i / (n - 1)
        top, bot = zmap(max(op, cl)), zmap(min(op, cl))
        body = max(0.06, top - bot)
        zc = (top + bot) / 2
        m = white if cl >= op else black
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x, 0, zc))
        bd = bpy.context.object
        bd.scale = (0.17, 0.17, body)
        bpy.ops.object.transform_apply(scale=True)
        bevel(bd, 0.008)
        hz, lz = zmap(hi), zmap(lo)
        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.02, depth=hz - lz, location=(x, 0, (hz + lz) / 2))
        wk = bpy.context.object
        for ob in (bd, wk):
            ob.data.materials.append(m)
            # flat chart plane behind the Q, facing the camera
            ob.location.y += 2.2

    area('key', (-3.2, -3.0, 3.6), (math.radians(55), 0, math.radians(-40)), 3.0, 900, (1.0, 0.95, 0.88))
    area('rim', (3.4, 2.6, 1.6), (math.radians(70), 0, math.radians(130)), 2.5, 700, (0.45, 1.0, 0.5))
    area('fill', (0.5, -4.5, -1.0), (math.radians(100), 0, 0), 4.0, 120, (0.8, 0.9, 1.0))
    area('top', (0, 0.5, 4.5), (0, 0, 0), 2.0, 260, (1, 1, 1))
    camera((0.6, -7.6, 0.25), (0.1, 0, 0.05), 68, dof_target=(0, 0, 0), fstop=4.0)
    sc.render.filepath = os.path.join(OUT, 'sculpture.png')

elif MODE == 'board':
    sc.render.film_transparent = False
    sc.render.resolution_x = SIZE
    sc.render.resolution_y = int(SIZE * 0.62)
    bg.inputs['Color'].default_value = (0.0, 0.0, 0.0, 1)
    bpy.ops.mesh.primitive_plane_add(size=16)
    p = bpy.context.object
    p.data.materials.append(mat_board(scale=3.4, glow=0.7))
    # a few chips on the board
    chipm = bpy.data.materials.new('chip')
    chipm.use_nodes = True
    chipm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.012, 0.014, 0.014, 1)
    chipm.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.35
    for (x, y, s) in [(-1.2, 0.6, 0.9), (1.4, 2.2, 1.3), (-2.6, 3.4, 0.7), (0.4, -1.4, 0.6)]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, 0.06))
        c = bpy.context.object
        c.scale = (s, s, 0.12)
        bpy.ops.object.transform_apply(scale=True)
        bevel(c, 0.01)
        c.data.materials.append(chipm)
    area('key', (-3, -2, 2.2), (math.radians(60), 0, math.radians(-50)), 4, 220, (1.0, 0.93, 0.85))
    area('rim', (3, 5, 1.2), (math.radians(75), 0, math.radians(150)), 4, 160, (0.4, 1.0, 0.6))
    camera((0, -3.6, 3.9), (0, 0.9, 0), 50, dof_target=(0, 0.2, 0), fstop=2.0)
    sc.render.filepath = os.path.join(OUT, 'board.png')

bpy.ops.render.render(write_still=True)
print('WROTE', sc.render.filepath)
