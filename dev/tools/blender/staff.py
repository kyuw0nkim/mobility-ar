# 퍼레이드 숨은 기능의 '과학관 꼬마 로봇' (로우폴리): 아파트를 3번 터치하면 걸어 나와 손을 흔든다
#   python3 tools/blender/staff.py <출력 폴더> [--preview]
#   → staff.glb (페이지가 three.js로 불러와 관절을 직접 움직임) + preview-staff.png (손 흔드는 자세)
# 관절마다 따로 된 물체(원점 = 관절 자리)로 만들어 이름으로 찾아 돌린다:
#   staff ─ body(엉덩이) ─ head, armR ─ forearmR, armL ─ forearmL, legR, legL
# 좌표: z 위, 얼굴이 -y(카메라 쪽). 키 약 4.6 (안테나 포함). 흰 몸 + 하늘색 포인트, 짙은 얼굴 화면에 빛나는 눈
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
WHITE, SHELL2 = mat('white', '#f7f8f8', 0.35), mat('shell2', '#e3e8ec', 0.4)          # 흰 몸통 (장난감처럼 매끈)
BLUE, BLUE2 = mat('blue', '#4fb8ee', 0.4), mat('blue2', '#2f86c8', 0.45)              # 하늘색 포인트
JOINT, VISOR = mat('joint', '#8d98a3', 0.5), mat('visor', '#16202c', 0.15)            # 회색 관절, 얼굴 화면(짙은 남색 유리)
ORANGE = mat('orange', '#ffad3b', 0.4)                                                  # 안테나 끝
def glow(name, hexcol, k=2.2):
    m = mat(name, hexcol, 0.3); b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Emission Color'].default_value = (*lin(hexcol), 1); b.inputs['Emission Strength'].default_value = k
    return m
EYE, CHEST = glow('eye', '#7ff3ff', 2.4), glow('chest', '#5fd4ff', 1.8)                 # 빛나는 눈·가슴 불빛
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
def boxf(bm, c, s, mi, taper=1.0, bev=0.0, seg=2):
    r = bmesh.ops.create_cube(bm, size=1)
    for v in r['verts']:
        k = taper if v.co.z > 0 else 1.0
        v.co = Vector((c[0] + v.co.x * s[0] * k, c[1] + v.co.y * s[1] * (1 if k == 1 else (1 + k) / 2), c[2] + v.co.z * s[2]))
    fs = {f for v in r['verts'] for f in v.link_faces}
    for f in fs: f.material_index = mi
    if bev:
        es = list({e for v in r['verts'] for e in v.link_edges})
        res = bmesh.ops.bevel(bm, geom=es, offset=bev, segments=seg, profile=0.5, clamp_overlap=True, affect='EDGES')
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

def disc(bm, c, r, d, mi, axis='Y', seg=12):
    """원판 (axis 방향 두께 d)"""
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=d)
    R = Matrix.Rotation(math.pi / 2, 3, 'X' if axis == 'Y' else 'Y') if axis != 'Z' else Matrix.Identity(3)
    for v in res['verts']: v.co = R @ v.co + Vector(c)
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi

# 작은 로봇: 둥근 네모 머리(짙은 얼굴 화면에 빛나는 눈) + 안테나, 흰 몸통에 하늘색 포인트, 공 모양 손, 짧은 다리
HIP = 0.8
root = part('staff')
body = part('body', root, (0, 0, HIP))
def b_body(bm, i):
    loft(bm, [(-0.05, 0, 0, 0.5, 0.4), (0.12, 0, 0, 0.56, 0.45)], i['joint'], seg=12)                 # 허리 관절
    boxf(bm, (0, 0, 0.78), (1.32, 1.0, 1.34), i['white'], taper=1.1, bev=0.3, seg=3)                 # 몸통
    boxf(bm, (0, 0, 0.2), (1.38, 1.06, 0.2), i['blue'], bev=0.08)                                     # 하늘색 허리띠
    boxf(bm, (0, -0.47, 0.88), (0.8, 0.12, 0.66), i['shell2'], bev=0.12, seg=2)                      # 가슴 판
    disc(bm, (0, -0.55, 0.96), 0.17, 0.06, i['chest'], seg=16)                                       # 가슴 불빛
    disc(bm, (0, -0.53, 0.96), 0.23, 0.04, i['blue2'], seg=16)
    for k in range(3): boxf(bm, (-0.2 + k * 0.2, -0.55, 0.67), (0.1, 0.04, 0.07), i['blue' if k != 1 else 'orange'], bev=0.02)  # 작은 단추
    loft(bm, [(1.42, 0, 0, 0.22, 0.22), (1.66, 0, 0, 0.18, 0.18)], i['joint'], seg=10)              # 목
add(body, b_body, [WHITE, SHELL2, BLUE, BLUE2, JOINT, CHEST, ORANGE])

head = part('head', body, (0, 0, 1.6))
HC = 0.72   # 머리 가운데 높이
def b_head(bm, i):
    boxf(bm, (0, 0, HC), (1.62, 1.22, 1.24), i['white'], bev=0.36, seg=3)                             # 머리
    boxf(bm, (0, -0.57, HC - 0.02), (1.24, 0.12, 0.8), i['visor'], bev=0.05, seg=2)                   # 얼굴 화면
    for sx in (-1, 1):
        boxf(bm, (sx * 0.28, -0.635, HC + 0.04), (0.17, 0.03, 0.3), i['eye'], bev=0.07, seg=2)       # 눈
        disc(bm, (sx * 0.83, 0, HC), 0.3, 0.12, i['blue'], axis='X', seg=14)                         # 귀
        disc(bm, (sx * 0.9, 0, HC), 0.17, 0.06, i['blue2'], axis='X', seg=12)
    loft(bm, [(HC - 0.24, 0, -0.635, 0.1, 0.012), (HC - 0.2, 0, -0.635, 0.15, 0.012)], i['eye'], seg=8)  # 웃는 입
    loft(bm, [(HC + 0.6, 0, 0, 0.05, 0.05), (HC + 1.02, 0, 0, 0.04, 0.04)], i['joint'], seg=6)      # 안테나
    ball(bm, (0, 0, HC + 1.08), 0.11, i['orange'], sub=2)
    disc(bm, (0, 0, HC + 0.62), 0.16, 0.06, i['blue'], axis='Z', seg=12)
add(head, b_head, [WHITE, VISOR, EYE, BLUE, BLUE2, JOINT, ORANGE])

for side, sx in (('R', -1), ('L', 1)):   # R = 로봇의 오른쪽 = 화면 왼쪽(-x)
    arm = part(f'arm{side}', body, (sx * 0.8, 0, 1.22))
    def b_arm(bm, i, sx=sx):
        ball(bm, (0, 0, 0), 0.22, i['blue'], sub=2)                                                   # 어깨
        loft(bm, [(-0.5, 0, 0, 0.1, 0.1), (-0.1, 0, 0, 0.1, 0.1)], i['joint'], seg=8)                # 위팔
    add(arm, b_arm, [BLUE, JOINT])
    fore = part(f'forearm{side}', arm, (0, 0, -0.52))
    def b_fore(bm, i):
        loft(bm, [(-0.42, 0, 0, 0.15, 0.15), (-0.05, 0, 0, 0.17, 0.17), (0.05, 0, 0, 0.13, 0.13)], i['white'], seg=10)   # 아래팔
        ball(bm, (0, 0, -0.56), 0.2, i['blue'], sub=2)                                                # 공 손
    add(fore, b_fore, [WHITE, BLUE])
    leg = part(f'leg{side}', root, (sx * 0.34, 0, HIP))
    def b_leg(bm, i):
        loft(bm, [(-HIP + 0.25, 0, 0, 0.15, 0.15), (0.0, 0, 0, 0.15, 0.15)], i['joint'], seg=8)      # 다리
        boxf(bm, (0, -0.08, -HIP + 0.19), (0.44, 0.66, 0.34), i['white'], bev=0.13, seg=3)            # 발
        boxf(bm, (0, -0.08, -HIP + 0.035), (0.46, 0.68, 0.07), i['blue2'], bev=0.03)                 # 발바닥
    add(leg, b_leg, [JOINT, WHITE, BLUE2])

# 손 흔드는 자세 (미리보기·확인용. 페이지에서는 코드가 직접 움직임)
def wave_pose(t=0.3):
    bpy.data.objects['armR'].rotation_euler = (0, math.radians(150), 0)
    bpy.data.objects['forearmR'].rotation_euler = (0, math.radians(35 + 22 * math.sin(t * 7)), 0)   # 팔꿈치는 머리 쪽으로
    bpy.data.objects['armL'].rotation_euler = (0, math.radians(-8), 0)
    bpy.data.objects['head'].rotation_euler = (0, math.radians(-6), 0)

bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'staff.glb'), export_format='GLB', use_selection=False,
                          export_apply=False, export_animations=False, export_yup=True)
print('glb', os.path.getsize(os.path.join(OUT, 'staff.glb')))

if PREVIEW:
    cd = bpy.data.cameras.new('cam'); cd.lens = 85
    cam = bpy.data.objects.new('cam', cd); coll.objects.link(cam)
    cam.location = (0, -14, 3.0)
    cam.rotation_euler = (Vector((0, 0, 2.3)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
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
