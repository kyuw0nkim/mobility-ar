# 퍼레이드 새해 장식의 '양' (2027 정미년 붉은 양의 해): 차들 사이에 끼어 길을 따라 걸어간다
#   python3 tools/blender/sheep.py <출력 폴더> [--preview]
#   → sheep.glb (페이지가 three.js로 불러와 다리·목·꼬리를 직접 움직임) + preview-sheep.png
# 관절 이름은 루돌프(reindeer.py)와 같아 show-decor.js의 걷기 움직임을 그대로 쓴다:
#   sheep ─ body ─ neck(머리·귀·뿔 포함), tail, legFL─kneeFL, legFR─kneeFR, legBL─kneeBL, legBR─kneeBR
# 좌표: z 위, 얼굴이 +x(걸어가는 쪽). 봉제 인형 같은 모습: 뭉게구름처럼 이어진 하얀 털, 둥근 얼굴, 빨간 목도리
# 털은 작은 공을 빽빽하게 붙이지 않는다 (알갱이가 모인 것처럼 보여 징그러움). 큰 뭉치 몇 개를 하나로 녹여 붙인다
import bpy, bmesh, math, sys, os, random
from mathutils import Vector

args = [a for a in sys.argv[1:] if not a.startswith('--')]
OUT = args[0] if args else 'out'
PREVIEW = '--preview' in sys.argv
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
coll = scene.collection
rnd = random.Random(5)

def lin(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
MATS = {}
def mat(name, hexcol, rough=0.75):
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name)
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*lin(hexcol), 1)
    b.inputs['Roughness'].default_value = rough
    MATS[name] = m
    return m
WOOL = mat('wool', '#fffaf2', 0.95)
FACE, FACE2 = mat('face', '#f6dcc6', 0.8), mat('face2', '#efc6b0', 0.8)     # 살구빛 얼굴·귀 안쪽
LEGM, HOOF = mat('legm', '#f0d5bf'), mat('hoof', '#6b5850', 0.6)
EYE, SHINE, CHEEK = mat('eye', '#2a2326', 0.25), mat('shine', '#ffffff', 0.3), mat('cheek', '#f5b0ac', 0.8)
HORN = mat('horn', '#ecd6ac', 0.6)
SCARF = mat('scarf', '#d9201f', 0.8)   # 단색 빨간 목도리
BELL = mat('bell', '#f2c230', 0.3)

def part(name, parent=None, at=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    o = bpy.data.objects.new(name, me); coll.objects.link(o)
    o.location = at
    if parent: o.parent = parent
    return o
def add(o, build, mats):
    bm = bmesh.new()
    if len(o.data.vertices): bm.from_mesh(o.data)
    for m in mats:
        if m.name not in [x.name for x in o.data.materials]: o.data.materials.append(m)
    idx = {m.name: [x.name for x in o.data.materials].index(m.name) for m in mats}
    build(bm, idx)
    soft = {idx[n] for n in idx if n != 'hoof'}
    for f in bm.faces: f.smooth = f.material_index in soft  # 발굽만 깎은 면, 나머지는 모두 부드럽게
    bm.to_mesh(o.data); bm.free()
def paint(fs, mi, alt=None):
    for f in fs: f.material_index = alt if (alt is not None and rnd.random() < 0.3) else mi
def ball(bm, c, r, mi, sub=1, sq=(1, 1, 1), jit=0.06, alt=None):
    res = bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in res['verts']:
        d = 1 + rnd.uniform(-jit, jit)
        v.co = Vector((c[0] + v.co.x * sq[0] * d, c[1] + v.co.y * sq[1] * d, c[2] + v.co.z * sq[2] * d))
    paint({f for v in res['verts'] for f in v.link_faces}, mi, alt)
def rod(bm, a, b, r1, r2, mi, seg=6, alt=None):
    """a에서 b까지 굵기 r1→r2 막대"""
    a, b = Vector(a), Vector(b)
    d = b - a
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=d.length)
    q = d.to_track_quat('Z', 'Y')
    for v in res['verts']:
        v.co = a + q @ (v.co + Vector((0, 0, d.length / 2)))
    paint({f for v in res['verts'] for f in v.link_faces}, mi, alt)

def cloud(bm, ps, mi, voxel=0.07, smooth=10, ratio=0.35):
    """큰 공 몇 개를 하나로 녹여 붙인 뭉게구름 덩어리 (골이 부드럽게 이어짐). ps: [(가운데, 반지름)]"""
    t = bmesh.new()
    for c, r in ps:
        for v in bmesh.ops.create_icosphere(t, subdivisions=4, radius=r)['verts']: v.co = v.co + Vector(c)
    me = bpy.data.meshes.new('tmp'); t.to_mesh(me); t.free()
    o = bpy.data.objects.new('tmp', me); coll.objects.link(o)
    m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = voxel
    m = o.modifiers.new('s', 'SMOOTH'); m.factor = 0.5; m.iterations = smooth
    m = o.modifiers.new('d', 'DECIMATE'); m.ratio = ratio
    ev = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    n0 = len(bm.faces); bm.from_mesh(ev); bm.faces.ensure_lookup_table()
    for f in bm.faces[n0:]: f.material_index = mi
    bpy.data.objects.remove(o)
def tube(bm, pts, r0, r1, mi, seg=10):
    """점들을 잇는 매끈한 관 (끝으로 갈수록 가늘게, 끝은 둥글게)"""
    pts = [Vector(p) for p in pts]; rings = []
    for k, p in enumerate(pts):
        d = (pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]).normalized()
        q = d.to_track_quat('Z', 'Y'); r = r0 + (r1 - r0) * k / (len(pts) - 1)
        rings.append([bm.verts.new(p + q @ Vector((math.cos(a) * r, math.sin(a) * r, 0))) for a in (2 * math.pi * m / seg for m in range(seg))])
    for A, B in zip(rings, rings[1:]):
        for m in range(seg): bm.faces.new((A[m], A[(m + 1) % seg], B[(m + 1) % seg], B[m])).material_index = mi
    ball(bm, pts[-1], r1, mi, 2, jit=0)

root = part('sheep')
BODY_Z = 1.6
body = part('body', root, (0, 0, BODY_Z))
def b_body(bm, i):
    ps = [((0, 0, 0.02), 0.92), ((0.5, 0, 0.0), 0.85), ((-0.5, 0, 0.02), 0.87)]                       # 속 몸통
    ps += [((x, 0, z), r) for x, z, r in ((0.6, 0.56, 0.44), (-0.06, 0.74, 0.5), (-0.72, 0.56, 0.46), (-1.12, 0.02, 0.46), (-0.72, -0.5, 0.44), (0.0, -0.58, 0.46), (0.72, -0.46, 0.42))]
    for s_ in (-1, 1):                                                                                 # 옆구리: 큰 뭉치 넷씩만
        ps += [((x, s_ * y, z), r) for x, y, z, r in ((0.66, 0.62, 0.12, 0.48), (-0.02, 0.7, 0.26, 0.52), (-0.7, 0.62, 0.1, 0.5), (0.0, 0.66, -0.34, 0.44))]
    cloud(bm, ps, i['wool'], 0.06, 7, 0.3)
add(body, b_body, [WOOL])
neck = part('neck', body, (0.98, 0, 0.42))
NECK_A = (0.34, 0, 0.62)   # 목이 뻗는 방향 (앞으로 기울어짐): 목도리도 이 축에 맞춰 건다
def b_neck(bm, i):
    tube(bm, [Vector(NECK_A) * t for t in (-0.3, 0.2, 0.7, 1.1)], 0.44, 0.4, i['wool'], 16)
    H = Vector((0.55, 0, 1.08))                                                                        # 머리 가운데
    cloud(bm, [(H, 0.66), (H + Vector((0.42, 0, -0.17)), 0.43)], i['face'], 0.06, 14, 0.3)            # 둥근 얼굴 + 짧은 주둥이
    cloud(bm, [(H + Vector(p), r) for p, r in (((-0.12, 0, 0.5), 0.42), ((0.24, 0, 0.55), 0.27), ((-0.02, 0.32, 0.42), 0.33), ((-0.02, -0.32, 0.42), 0.33),
                                               ((-0.45, 0, 0.25), 0.4), ((-0.34, 0.3, 0.05), 0.34), ((-0.34, -0.3, 0.05), 0.34))], i['wool'], 0.06, 8, 0.35)   # 머리털 모자
    ball(bm, H + Vector((0.84, 0, -0.08)), 0.085, i['eye'], 2, sq=(0.6, 1.35, 0.85), jit=0)            # 작은 코
    for s_ in (-1, 1):
        ball(bm, H + Vector((0.47, s_ * 0.45, 0.08)), 0.125, i['eye'], 3, sq=(0.75, 0.6, 1.15), jit=0)    # 동그란 눈 + 반짝임
        ball(bm, H + Vector((0.53, s_ * 0.495, 0.14)), 0.036, i['shine'], 2, jit=0)
        ball(bm, H + Vector((0.5, s_ * 0.42, -0.17)), 0.13, i['cheek'], 2, sq=(0.9, 0.5, 0.65), jit=0)    # 볼터치
        # 옆으로 살짝 처진 귀
        for r, off, m in ((0.3, 0, 'face'), (0.21, 0.07, 'face2')):
            vs0 = len(bm.verts); ball(bm, (0, 0, 0), r, i[m], 3, sq=(0.42, 1.25, 0.62), jit=0); bm.verts.ensure_lookup_table()
            for v in bm.verts[vs0:]:
                a = -s_ * 0.45; y, z = v.co.y, v.co.z
                v.co = H + Vector((-0.02 + off + v.co.x, s_ * 0.8 + y * math.cos(a) - z * math.sin(a), 0.0 + y * math.sin(a) + z * math.cos(a)))
        # 동그랗게 말린 작은 뿔
        arc = [H + Vector((-0.22 + 0.2 * math.cos(t), s_ * (0.55 + 0.05 * t / 4), 0.36 + 0.2 * math.sin(t))) for t in (0.4 + 3.7 * k / 14 for k in range(15))]
        tube(bm, arc, 0.105, 0.05, i['horn'])
    # 빨간 목도리: 목 축에 수직인 도톰한 고리 (앞이 낮고 뒤가 높게 기울어짐), 가장 낮은 앞쪽에 금방울
    ax = Vector(NECK_A).normalized(); u = Vector((0, 1, 0)); w = u.cross(ax)      # w: 고리의 앞쪽(아래로 기운 쪽)
    c0, R, NU, NV = Vector(NECK_A) * 0.42, 0.5, 40, 14
    grid = []
    for a in (2 * math.pi * k / NU for k in range(NU)):
        out = w * math.cos(a) + u * math.sin(a)
        grid.append([bm.verts.new(c0 + out * (R + 0.12 * math.cos(b)) + ax * 0.18 * math.sin(b))
                     for b in (2 * math.pi * m / NV for m in range(NV))])
    for k in range(NU):
        for m in range(NV):
            f = bm.faces.new((grid[k][m], grid[(k + 1) % NU][m], grid[(k + 1) % NU][(m + 1) % NV], grid[k][(m + 1) % NV]))
            f.material_index = i['scarf']
    bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if f.material_index == i['scarf']])
    ball(bm, c0 + w * (R + 0.17) - ax * 0.16, 0.14, i['bell'], 3, jit=0)
add(neck, b_neck, [WOOL, FACE, FACE2, EYE, SHINE, CHEEK, HORN, BELL, SCARF])
tail = part('tail', body, (-1.42, 0, 0.25))
add(tail, lambda bm, i: ball(bm, (-0.1, 0, 0.04), 0.27, i['wool'], 3, sq=(1.1, 0.9, 0.95), jit=0), [WOOL])
# 다리: 엉덩이(leg*) ─ 무릎(knee*) 두 마디. 짧고 통통한 살구빛 다리
LEG = BODY_Z - 0.45
for nm, x, y in (('FL', 0.62, 0.4), ('FR', 0.62, -0.4), ('BL', -0.62, 0.42), ('BR', -0.62, -0.42)):
    leg = part(f'leg{nm}', body, (x, y, -0.45))
    kz = -0.52
    add(leg, lambda bm, i: tube(bm, [(0, 0, z) for z in (0.1, -0.2, kz)], 0.2, 0.165, i['legm'], 14), [LEGM])
    knee = part(f'knee{nm}', leg, (0, 0, kz))
    def b_low(bm, i):
        h = LEG + kz
        tube(bm, [(0, 0, 0), (0, 0, -h / 2), (0, 0, -h + 0.2)], 0.165, 0.16, i['legm'], 14)
        rod(bm, (0, 0, -h + 0.22), (0, 0, -h), 0.17, 0.185, i['hoof'], 12)
    add(knee, b_low, [LEGM, HOOF])

bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'sheep.glb'), export_format='GLB', use_selection=False,
                          export_apply=False, export_animations=False, export_yup=True)
print('glb', os.path.getsize(os.path.join(OUT, 'sheep.glb')))

if PREVIEW:
    cd = bpy.data.cameras.new('cam'); cd.lens = 70
    cam = bpy.data.objects.new('cam', cd); coll.objects.link(cam)
    sd = bpy.data.lights.new('sun', 'SUN'); sd.energy = 3.2; sd.angle = math.radians(14)
    sun = bpy.data.objects.new('sun', sd); coll.objects.link(sun)
    sun.rotation_euler = Vector((38, 52, -52)).to_track_quat('-Z', 'Y').to_euler()
    w = bpy.data.worlds.new('w'); scene.world = w
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (1, 1, 1, 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.7
    bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=30)
    g = bpy.data.meshes.new('ground'); bm.to_mesh(g); bm.free()
    go = bpy.data.objects.new('ground', g); coll.objects.link(go); g.materials.append(mat('floor', '#f4f4f2'))
    scene.view_settings.view_transform = 'Standard'; scene.view_settings.exposure = -0.3
    r = scene.render; r.engine = 'CYCLES'; scene.cycles.samples = 32; scene.cycles.device = 'CPU'
    r.resolution_x, r.resolution_y = 700, 800
    paths = []
    for name, ang in (('three', -35), ('side', -90), ('front', 0)):
        a = math.radians(ang)
        cam.location = (Vector((math.sin(-a) * 13, -math.cos(a) * 13, 3.2)))
        cam.rotation_euler = (Vector((0.2, 0, 1.7)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        root.rotation_euler = (0, 0, math.radians(-90))  # 얼굴(+x)이 화면 왼쪽을 보게 돌려서 사진처럼
        scene.camera = cam
        r.filepath = os.path.join(OUT, f'view-{name}.png'); paths.append(r.filepath)
        bpy.ops.render.render(write_still=True)
    from PIL import Image
    ims = [Image.open(q) for q in paths]
    sheet = Image.new('RGB', (sum(i.width for i in ims), ims[0].height), 'white')
    x = 0
    for im in ims: sheet.paste(im, (x, 0)); x += im.width
    sheet.save(os.path.join(OUT, 'preview-sheep.png'))
    for q in paths: os.remove(q)
print('done', OUT)
