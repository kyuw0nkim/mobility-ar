# 퍼레이드 숨은 기능의 '과학관 직원' (로우폴리): 아파트를 3번 터치하면 걸어 나와 손을 흔든다
#   python3 tools/blender/staff.py <출력 폴더> [--preview]
#   → staff.glb (페이지가 three.js로 불러와 관절을 직접 움직임) + preview-staff.png (손 흔드는 자세)
# 관절마다 따로 된 물체(원점 = 관절 자리)로 만들어 이름으로 찾아 돌린다:
#   staff ─ body(엉덩이) ─ head, armR ─ forearmR, armL ─ forearmL, legR, legL
# 좌표: z 위, 얼굴이 -y(카메라 쪽). 키 약 6.3 (실제 비율의 각진 로우폴리 여자 직원: 연한 하늘색 반팔 셔츠, 하늘색 사원증 목걸이)
import bpy, bmesh, math, sys, os
from mathutils import Vector, Matrix

args = [a for a in sys.argv[1:] if not a.startswith('--')]
OUT = args[0] if args else 'out'
PREVIEW = '--preview' in sys.argv
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
coll = scene.collection

def lin(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
MATS = {}
def mat(name, hexcol, rough=0.8):
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name)
    try: m.use_nodes = True
    except Exception: pass
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*lin(hexcol), 1)
    b.inputs['Roughness'].default_value = rough
    MATS[name] = m
    return m
SKIN, HAIR = mat('skin', '#f0c8a4', 0.7), mat('hair', '#2b2220', 0.85)
SHIRT, COLLAR = mat('shirt', '#bfe0f5', 0.8), mat('collar', '#d6ecfa', 0.8)   # 연한 하늘색 반팔 셔츠
PANTS, SHOE, SOLE = mat('pants', '#3f4456', 0.9), mat('shoe', '#5d6678', 0.7), mat('sole', '#f2f2ef', 0.6)
CARD, STRAP, PHOTO = mat('card', '#ffffff', 0.5), mat('strap', '#5ec2f0', 0.6), mat('photo', '#9db4c8', 0.6)   # 사원증: 하늘색 목걸이줄
DARK, CHEEK, LIP = mat('eye', '#1d1f24', 0.4), mat('cheek', '#f2ada0', 0.8), mat('lip', '#d9837a', 0.6)

def part(name, parent=None, at=(0, 0, 0)):
    """빈 관절 물체 (원점 = 관절)"""
    me = bpy.data.meshes.new(name)
    o = bpy.data.objects.new(name, me); coll.objects.link(o)
    o.location = at
    if parent: o.parent = parent
    return o
def add(o, build, mats):
    """o 메시에 bmesh로 모양 추가 (o의 지역 좌표)"""
    bm = bmesh.new()
    if len(o.data.vertices): bm.from_mesh(o.data)
    start = len(o.data.materials)
    for m in mats:
        if m.name not in [x.name for x in o.data.materials]: o.data.materials.append(m)
    idx = {m.name: [x.name for x in o.data.materials].index(m.name) for m in mats}
    build(bm, idx)
    bm.to_mesh(o.data); bm.free()
def boxf(bm, c, s, mi, taper=1.0, bev=0.0):
    r = bmesh.ops.create_cube(bm, size=1)
    for v in r['verts']:
        k = taper if v.co.z > 0 else 1.0
        v.co = Vector((c[0] + v.co.x * s[0] * k, c[1] + v.co.y * s[1] * (1 if k == 1 else (1 + k) / 2), c[2] + v.co.z * s[2]))
    fs = {f for v in r['verts'] for f in v.link_faces}
    for f in fs: f.material_index = mi
    if bev:
        es = list({e for v in r['verts'] for e in v.link_edges})
        res = bmesh.ops.bevel(bm, geom=es, offset=bev, segments=2, affect='EDGES')
        for f in res['faces']: f.material_index = mi   # 둥근 모서리 면도 같은 색
def ball(bm, c, r, mi, sub=2, sq=(1, 1, 1), smooth=False):
    res = bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in res['verts']: v.co = Vector((c[0] + v.co.x * sq[0], c[1] + v.co.y * sq[1], c[2] + v.co.z * sq[2]))
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi; f.smooth = smooth
    return res['verts']
def cyl(bm, c, r1, r2, h, mi, seg=8):
    """c에서 아래로 h 만큼 (관절에서 아래로 매달린 팔다리)"""
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r2, radius2=r1, depth=h)
    for v in res['verts']: v.co = Vector((c[0] + v.co.x, c[1] + v.co.y, c[2] - h / 2 + v.co.z))
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi

# 단면(타원 고리)을 쌓아 만든 각진 몸 (레퍼런스처럼 실제 비율 로우폴리, 면 평평하게)
def loft(bm, rings, mi, seg=8, cap=(True, True), rot=0.0):
    """rings: [(z, cx, cy, rx, ry)] 아래→위"""
    vs = []
    for (z, cx, cy, rx, ry) in rings:
        vs.append([bm.verts.new((cx + rx * math.cos(rot + 2 * math.pi * k / seg), cy + ry * math.sin(rot + 2 * math.pi * k / seg), z)) for k in range(seg)])
    fs = []
    for a, b in zip(vs, vs[1:]):
        for k in range(seg):
            fs.append(bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k])))
    if cap[0]: fs.append(bm.faces.new(list(reversed(vs[0]))))
    if cap[1]: fs.append(bm.faces.new(vs[-1]))
    for f in fs: f.material_index = mi; f.smooth = False
    return vs

HIP = 3.0
root = part('staff')
body = part('body', root, (0, 0, HIP))
def b_body(bm, i):
    # 엉덩이(바지)
    loft(bm, [(-0.28, 0, 0.0, 0.58, 0.34), (0.0, 0, 0.0, 0.6, 0.36), (0.16, 0, 0.0, 0.55, 0.33)], i['pants'])
    # 셔츠 (빼 입은 반팔 셔츠): 허리 조금 들어가고 가슴·어깨 넓게
    loft(bm, [(0.02, 0, 0.0, 0.6, 0.37), (0.55, 0, 0.0, 0.5, 0.31), (1.05, 0, -0.02, 0.57, 0.37),
              (1.45, 0, 0.0, 0.62, 0.34), (1.62, 0, 0.02, 0.36, 0.25)], i['shirt'])
    # 칼라 (양쪽 접힌 깃)
    for sx in (-1, 1):
        r = bmesh.ops.create_cube(bm, size=1)
        for v in r['verts']:
            p = Vector((v.co.x * 0.2, v.co.y * 0.04, v.co.z * 0.16))
            p.rotate(Matrix.Rotation(sx * 0.6, 3, 'Y')); p.rotate(Matrix.Rotation(-sx * 0.35, 3, 'Z'))
            v.co = p + Vector((sx * 0.13, -0.2, 1.62))
        for f in {f for v in r['verts'] for f in v.link_faces}: f.material_index = i['collar']
    boxf(bm, (0, -0.335, 0.8), (0.07, 0.02, 1.4), i['collar'])                 # 단추 줄
    for k in range(4): ball(bm, (0, -0.35, 0.35 + k * 0.33), 0.03, i['card'], sub=1)
    # 사원증 목걸이 (하늘색 줄) + 카드
    for sx in (-1, 1):
        a, b = Vector((sx * 0.2, -0.24, 1.66)), Vector((sx * 0.06, -0.42, 1.0))
        d = b - a; n = 6
        for k in range(n):
            c = a + d * ((k + 0.5) / n); c.y = -0.25 - 0.17 * math.sin(math.pi * 0.5 * (k + 0.5) / n) - 0.02
            boxf(bm, tuple(c), (0.07, 0.025, d.length / n + 0.02), i['strap'])
    boxf(bm, (0, -0.44, 0.86), (0.3, 0.03, 0.4), i['card'])                       # 카드
    boxf(bm, (0, -0.46, 0.98), (0.3, 0.02, 0.1), i['strap'])                      # 카드 위 하늘색 띠
    boxf(bm, (0, -0.46, 0.8), (0.12, 0.02, 0.13), i['photo'])                     # 사진 자리
    loft(bm, [(1.55, 0, 0.02, 0.16, 0.15), (1.82, 0, 0.02, 0.15, 0.14)], i['skin'], seg=6)   # 목
add(body, b_body, [PANTS, SHIRT, COLLAR, CARD, STRAP, PHOTO, SKIN])

head = part('head', body, (0, 0, 1.76))
HC = 0.56   # 머리 가운데 높이 (목 위)
def b_head(bm, i):
    # 얼굴: 각진 공, 아래로 갈수록 좁아지는 턱
    res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.46)
    for v in res['verts']:
        p = Vector((v.co.x * 0.92, v.co.y * 0.98, v.co.z * 1.2))
        if p.z < 0:
            t = min(1, -p.z / 0.55); p.x *= 1 - 0.38 * t; p.y *= 1 - 0.18 * t
        v.co = p + Vector((0, 0, HC))
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = i['skin']; f.smooth = False
    # 머리카락: 단발(턱 아래 어깨 위까지) + 옆 가르마 앞머리 + 낮게 묶은 짧은 머리
    res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.52)
    for v in res['verts']:
        p = Vector((v.co.x * 1.04, v.co.y * 1.06 + 0.035, v.co.z * 1.18))
        v.co = p + Vector((0, 0, HC + 0.03))
    kill = [v for v in res['verts'] if (v.co.y < -0.16 and v.co.z < HC + 0.24 - 0.25 * max(0.0, v.co.x) and abs(v.co.x) < 0.42) or v.co.z < HC - 0.5]
    bmesh.ops.delete(bm, geom=kill, context='VERTS')
    # 앞머리 (오른쪽으로 넘긴 덩어리)
    loft(bm, [(HC + 0.2, -0.08, -0.36, 0.3, 0.08), (HC + 0.46, 0.0, -0.3, 0.38, 0.14)], i['hair'], seg=6, rot=0.3)
    # 뒤로 낮게 묶은 머리 (여자 직원 느낌)
    ball(bm, (0, 0.56, HC - 0.22), 0.18, i['hair'], sub=1, sq=(1, 0.9, 1.1))
    loft(bm, [(HC - 0.7, 0, 0.6, 0.08, 0.07), (HC - 0.32, 0, 0.6, 0.13, 0.11)], i['hair'], seg=6)
    # 눈·눈썹·코·입
    for sx in (-1, 1):
        boxf(bm, (sx * 0.16, -0.44, HC + 0.04), (0.08, 0.03, 0.11), i['eye'])
        boxf(bm, (sx * 0.17, -0.44, HC + 0.19), (0.15, 0.03, 0.035), i['hair'])
        ball(bm, (sx * 0.24, -0.37, HC - 0.1), 0.035, i['cheek'], sub=1, sq=(1, 0.4, 0.6))
        ball(bm, (sx * 0.42, 0, HC + 0.0), 0.07, i['skin'], sub=1, sq=(0.5, 1, 1.3))
    boxf(bm, (0, -0.46, HC - 0.06), (0.06, 0.06, 0.13), i['skin'])                     # 코
    boxf(bm, (0, -0.38, HC - 0.26), (0.13, 0.03, 0.035), i['lip'])                      # 입
add(head, b_head, [HAIR, SKIN, DARK, CHEEK, LIP])

for side, sx in (('R', -1), ('L', 1)):   # R = 직원의 오른쪽 = 화면 왼쪽(-x)
    arm = part(f'arm{side}', body, (sx * 0.6, 0, 1.43))
    def b_arm(bm, i, sx=sx):
        loft(bm, [(-0.48, sx * 0.03, 0, 0.19, 0.18), (-0.02, 0, 0, 0.2, 0.19), (0.07, -sx * 0.08, 0, 0.12, 0.14)], i['shirt'])   # 반팔 소매
        loft(bm, [(-0.95, sx * 0.04, 0, 0.15, 0.15), (-0.45, sx * 0.03, 0, 0.17, 0.17)], i['skin'], seg=6)
    add(arm, b_arm, [SHIRT, SKIN])
    fore = part(f'forearm{side}', arm, (sx * 0.04, 0, -0.95))
    def b_fore(bm, i):
        loft(bm, [(-0.78, 0, 0, 0.12, 0.115), (0.02, 0, 0, 0.15, 0.15)], i['skin'], seg=6)
        boxf(bm, (0, -0.01, -0.95), (0.18, 0.26, 0.36), i['skin'], bev=0.05)                  # 손
    add(fore, b_fore, [SKIN])
    leg = part(f'leg{side}', root, (sx * 0.27, 0, HIP))
    def b_leg(bm, i):
        loft(bm, [(-HIP + 0.32, 0, 0.0, 0.17, 0.18), (-1.45, 0, 0.0, 0.18, 0.19), (-0.9, 0, -0.01, 0.22, 0.23), (0.0, 0, 0.0, 0.29, 0.3)], i['pants'])
        # 운동화: 흰 밑창 + 회청색 윗부분
        boxf(bm, (0, -0.12, -HIP + 0.06), (0.32, 0.82, 0.12), i['sole'], bev=0.03)
        loft(bm, [(-HIP + 0.12, 0, -0.1, 0.15, 0.38), (-HIP + 0.3, 0, -0.02, 0.13, 0.22)], i['shoe'], seg=8)
    add(leg, b_leg, [PANTS, SOLE, SHOE])

# 손 흔드는 자세 (미리보기·확인용. 페이지에서는 코드가 직접 움직임)
def wave_pose(t=0.3):
    bpy.data.objects['armR'].rotation_euler = (0, math.radians(150), 0)
    bpy.data.objects['forearmR'].rotation_euler = (0, math.radians(-25 + 30 * math.sin(t * 6)), 0)
    bpy.data.objects['armL'].rotation_euler = (0, math.radians(-8), 0)
    bpy.data.objects['head'].rotation_euler = (0, math.radians(-6), 0)

bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'staff.glb'), export_format='GLB', use_selection=False,
                          export_apply=False, export_animations=False, export_yup=True)
print('glb', os.path.getsize(os.path.join(OUT, 'staff.glb')))

if PREVIEW:
    cd = bpy.data.cameras.new('cam'); cd.lens = 85
    cam = bpy.data.objects.new('cam', cd); coll.objects.link(cam)
    cam.location = (0, -17, 4.6)
    cam.rotation_euler = (Vector((0, 0, 3.25)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sd = bpy.data.lights.new('sun', 'SUN'); sd.energy = 3.2; sd.angle = math.radians(14)
    sun = bpy.data.objects.new('sun', sd); coll.objects.link(sun)
    sun.rotation_euler = Vector((38, 52, -52)).to_track_quat('-Z', 'Y').to_euler()
    w = bpy.data.worlds.new('w'); scene.world = w
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (*lin('#ffffff'), 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.7
    bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=30)
    g = bpy.data.meshes.new('ground'); bm.to_mesh(g); bm.free()
    go = bpy.data.objects.new('ground', g); coll.objects.link(go); g.materials.append(mat('floor', '#f4f4f2'))
    scene.view_settings.view_transform = 'Standard'; scene.view_settings.exposure = -0.3
    r = scene.render; r.engine = 'CYCLES'; scene.cycles.samples = 40; scene.cycles.device = 'CPU'
    r.resolution_x, r.resolution_y = 560, 1000
    rootobj = bpy.data.objects['staff']
    views = [('front', 0, False), ('wave', 0, True), ('three', -40, False), ('side', -90, False), ('back', 180, False)]
    paths = []
    for name, ang, waving in views:
        for o in ('armR', 'forearmR', 'armL', 'head'): bpy.data.objects[o].rotation_euler = (0, 0, 0)
        if waving: wave_pose()
        rootobj.rotation_euler = (0, 0, math.radians(ang))
        r.filepath = os.path.join(OUT, f'view-{name}.png'); paths.append(r.filepath)
        bpy.ops.render.render(write_still=True)
    from PIL import Image
    ims = [Image.open(q) for q in paths]
    sheet = Image.new('RGB', (sum(i.width for i in ims), ims[0].height), 'white')
    x = 0
    for im in ims: sheet.paste(im, (x, 0)); x += im.width
    sheet.save(os.path.join(OUT, 'preview-staff.png'))
    for q in paths: os.remove(q)
print('done', OUT)
