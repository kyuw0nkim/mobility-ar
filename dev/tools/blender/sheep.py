# 퍼레이드 새해 장식의 '양' (2027 정미년 양띠, 루돌프와 같은 로우폴리 장난감 느낌): 차들 사이에 끼어 길을 따라 걸어간다
#   python3 tools/blender/sheep.py <출력 폴더> [--preview]
#   → sheep.glb (페이지가 three.js로 불러와 다리·목·꼬리를 직접 움직임) + preview-sheep.png
# 관절 이름은 루돌프(reindeer.py)와 같아 show-decor.js의 걷기 움직임을 그대로 쓴다:
#   sheep ─ body ─ neck(머리·귀·뿔 포함), tail, legFL─kneeFL, legFR─kneeFR, legBL─kneeBL, legBR─kneeBR
# 좌표: z 위, 얼굴이 +x(걸어가는 쪽). 키 약 3.6, 몸 길이 약 3.6. 둥근 털뭉치가 겹친 복슬복슬한 하얀 털, 살구빛 얼굴, 빨간 목도리(붉은 양의 해)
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
WOOL = mat('wool', '#fffcf6', 0.95)   # 하얀 털. 뭉치 사이 골은 꼭짓점 색(Col)으로 어둡게 해 폭신해 보이게
def use_vertex_color(m):
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N['Principled BSDF']
    at = N.new('ShaderNodeVertexColor'); at.layer_name = 'Col'
    mx = N.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1
    mx.inputs[6].default_value = b.inputs['Base Color'].default_value[:]
    L.new(at.outputs['Color'], mx.inputs[7]); L.new(mx.outputs[2], b.inputs['Base Color'])
use_vertex_color(WOOL)
FACE, FACE2 = mat('face', '#f2d6bd'), mat('face2', '#e6c3a5')               # 살구빛 얼굴·귀
LEGM, HOOF = mat('legm', '#e9cdb2'), mat('hoof', '#5a4a44', 0.6)
EYE, CHEEK = mat('eye', '#1d1d22', 0.2), mat('cheek', '#f3a0a0', 0.6)
HORN = mat('horn', '#e6cfa3', 0.6)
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
    soft = {idx[n] for n in ('wool', 'scarf') if n in idx}
    for f in bm.faces: f.smooth = f.material_index in soft  # 털·목도리는 부드럽게, 나머지는 깎은 듯한 면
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

def puffs(c, sx, sy, sz, n, r, seed=0):
    """타원체 겉면에 고르게 놓은 털뭉치 [(가운데, 반지름)] (크기를 섞어 몽실몽실하게)"""
    gold = math.pi * (3 - math.sqrt(5))
    out = []
    for k in range(n):
        z = 1 - 2 * (k + 0.5) / n
        z = max(-1, min(1, z + rnd.uniform(-0.07, 0.07)))                  # 줄이 맞아 솔방울처럼 보이지 않게 흩뜨림
        rr = math.sqrt(1 - z * z); a = k * gold + seed + rnd.uniform(-0.16, 0.16)
        q = r * rnd.choice((0.88, 1.0, 1.0, 1.14))
        out.append((Vector((c[0] + math.cos(a) * rr * sx, c[1] + math.sin(a) * rr * sy, c[2] + z * sz)), q))
    return out
def wool(bm, ps, mi, core=None):
    """털뭉치를 둥근 공으로 만들고, 다른 뭉치 속에 묻힌 면은 지우고, 뭉치끼리 만나는 골은 꼭짓점 색으로 어둡게"""
    col = bm.verts.layers.float_color.get('Col') or bm.verts.layers.float_color.new('Col')
    for k, (c, r) in enumerate(ps):
        vs = bmesh.ops.create_icosphere(bm, subdivisions=3 if r > 0.4 else 2, radius=r)['verts']
        depth = {}
        for v in vs:
            v.co = v.co + c
            d = min(((v.co - c2).length - r2) for m, (c2, r2) in enumerate(ps) if m != k)   # 이웃 뭉치 겉면까지 거리 (안이면 음수)
            if core: d = min(d, core(v.co))
            depth[v] = d
            t = max(0.0, min(1.0, d / 0.14)); t = t * t * (3 - 2 * t)
            v[col] = (0.76 + 0.24 * t, 0.71 + 0.29 * t, 0.67 + 0.33 * t, 1)     # 골은 따뜻한 회색
        fs = {f for v in vs for f in v.link_faces}
        for f in fs: f.material_index = mi
        bmesh.ops.delete(bm, geom=[f for f in fs if all(depth[v] < -0.06 for v in f.verts)], context='FACES')

def white_rest(bm, c=(1, 1, 1, 1)):
    """꼭짓점 색을 안 정한 곳은 제 색 그대로"""
    col = bm.verts.layers.float_color['Col']
    for v in bm.verts:
        if v[col][3] == 0: v[col] = c

root = part('sheep')
BODY_Z = 1.75
body = part('body', root, (0, 0, BODY_Z))
def b_body(bm, i):
    ball(bm, (0, 0, 0.06), 1.0, i['wool'], 2, sq=(1.32, 0.93, 0.87), jit=0)   # 속 몸통 (뭉치 틈으로 안이 비치지 않게)
    wool(bm, puffs((0, 0, 0.08), 1.27, 0.88, 0.82, 74, 0.35), i['wool'],   # 볼록한 털뭉치를 촘촘히
         core=lambda p: (Vector((p.x / 1.32, p.y / 0.93, (p.z - 0.06) / 0.87)).length - 1) * 0.7)
    white_rest(bm, (0.76, 0.71, 0.67, 1))   # 속 몸통은 골 색
add(body, b_body, [WOOL])
neck = part('neck', body, (1.05, 0, 0.42))
NECK_A = (0.36, 0, 0.66)   # 목이 뻗는 방향 (앞으로 기울어짐): 목도리도 이 축에 맞춰 건다
def b_neck(bm, i):
    wool(bm, [(Vector(NECK_A) * t, 0.44 - 0.05 * t) for t in (0.0, 0.35, 0.7, 1.0)], i['wool'])   # 목도 털로
    ball(bm, (0.62, 0, 0.95), 0.6, i['face'], 2, sq=(1.15, 0.92, 0.95), alt=i['face2'])   # 얼굴 (살구빛)
    ball(bm, (1.1, 0, 0.78), 0.36, i['face'], 2, sq=(1.0, 1.05, 0.8))                       # 주둥이
    ball(bm, (1.42, 0, 0.86), 0.07, i['eye'], 1, sq=(0.6, 2.2, 0.9))                        # 코
    wool(bm, puffs((0.42, 0, 1.42), 0.4, 0.42, 0.24, 16, 0.25, 1.3), i['wool'])                           # 머리 위 털 앞머리
    for s_ in (-1, 1):
        ball(bm, (0.95, s_ * 0.42, 1.1), 0.11, i['eye'], 2, sq=(0.8, 0.6, 1.15))           # 까만 눈
        ball(bm, (1.0, s_ * 0.46, 0.8), 0.12, i['cheek'], 1, sq=(0.6, 0.5, 0.6))           # 볼터치
        ball(bm, (0.4, s_ * 0.78, 1.05), 0.3, i['face2'], 1, sq=(0.6, 1.35, 0.42))         # 옆으로 처진 귀
        # 뒤로 말린 작은 뿔
        pts = [(0.3, s_ * 0.38, 1.35), (0.05, s_ * 0.55, 1.55), (-0.22, s_ * 0.66, 1.4), (-0.25, s_ * 0.66, 1.12), (-0.05, s_ * 0.62, 1.0)]
        for k in range(len(pts) - 1): rod(bm, pts[k], pts[k + 1], 0.13 - 0.02 * k, 0.11 - 0.02 * k, i['horn'], 6)
    # 빨간 목도리: 목 축에 수직인 도톰한 고리 (앞이 낮고 뒤가 높게 기울어짐), 가장 낮은 앞쪽에 금방울
    ax = Vector(NECK_A).normalized(); u = Vector((0, 1, 0)); w = u.cross(ax)      # w: 고리의 앞쪽(아래로 기운 쪽)
    c0, R, NU, NV = Vector(NECK_A) * 0.5, 0.47, 28, 10
    grid = []
    for a in (2 * math.pi * k / NU for k in range(NU)):
        out = w * math.cos(a) + u * math.sin(a)
        grid.append([bm.verts.new(c0 + out * (R + 0.12 * math.cos(b)) + ax * (0.17 + 0.015 * math.sin(a * 5)) * math.sin(b))
                     for b in (2 * math.pi * m / NV for m in range(NV))])
    for k in range(NU):
        for m in range(NV):
            f = bm.faces.new((grid[k][m], grid[(k + 1) % NU][m], grid[(k + 1) % NU][(m + 1) % NV], grid[k][(m + 1) % NV]))
            f.material_index = i['scarf']
    bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if f.material_index == i['scarf']])
    ball(bm, c0 + w * (R + 0.17) - ax * 0.16, 0.14, i['bell'], 2, jit=0)
    white_rest(bm)
add(neck, b_neck, [WOOL, FACE, FACE2, EYE, CHEEK, HORN, BELL, SCARF])
tail = part('tail', body, (-1.45, 0, 0.3))
add(tail, lambda bm, i: wool(bm, [(Vector((-0.08, 0, 0.0)), 0.24), (Vector((-0.26, 0, 0.08)), 0.2), (Vector((-0.16, 0.12, 0.14)), 0.17), (Vector((-0.16, -0.12, 0.14)), 0.17)], i['wool']), [WOOL])
# 다리: 엉덩이(leg*) ─ 무릎(knee*) 두 마디. 짧고 곧은 살구빛 다리
LEG = BODY_Z - 0.45
for nm, x, y in (('FL', 0.8, 0.42), ('FR', 0.8, -0.42), ('BL', -0.8, 0.44), ('BR', -0.8, -0.44)):
    leg = part(f'leg{nm}', body, (x, y, -0.45))
    kz = -0.55
    def b_up(bm, i, kz=kz):
        rod(bm, (0, 0, 0.2), (0, 0, kz), 0.2, 0.12, i['legm'], 6)
        ball(bm, (0, 0, kz), 0.12, i['legm'], 1)
    add(leg, b_up, [LEGM])
    knee = part(f'knee{nm}', leg, (0, 0, kz))
    def b_low(bm, i, kz=kz):
        h = LEG + kz
        rod(bm, (0, 0, 0), (0, 0, -h + 0.22), 0.11, 0.1, i['legm'], 6)
        rod(bm, (0, 0, -h + 0.24), (0, 0, -h), 0.13, 0.15, i['hoof'], 6)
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
