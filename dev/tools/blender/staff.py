# 퍼레이드 숨은 기능의 '과학관 직원' (로우폴리): 아파트를 3번 터치하면 걸어 나와 손을 흔든다
#   python3 tools/blender/staff.py <출력 폴더> [--preview]
#   → staff.glb (페이지가 three.js로 불러와 관절을 직접 움직임) + preview-staff.png (손 흔드는 자세)
# 관절마다 따로 된 물체(원점 = 관절 자리)로 만들어 이름으로 찾아 돌린다:
#   staff ─ body(엉덩이) ─ head, armR ─ forearmR, armL ─ forearmL, legR, legL
# 좌표: z 위, 얼굴이 -y(카메라 쪽). 키 약 6 (차 길이 10 기준; 디오라마처럼 조금 크게, 머리 크게)
import bpy, bmesh, math, sys, os
from mathutils import Vector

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
SKIN, HAIR = mat('skin', '#f1c6a3', 0.7), mat('hair', '#2a211c', 0.9)
SHIRT, VEST = mat('shirt', '#f4f5f2', 0.8), mat('vest', '#1f5fa8', 0.85)   # 흰 셔츠 + 과학관 파란 조끼
PANTS, SHOE = mat('pants', '#3b4350', 0.9), mat('shoe', '#23262b', 0.6)
CARD, STRAP, DARK = mat('card', '#ffffff', 0.5), mat('strap', '#f2a33a', 0.7), mat('eye', '#1d1f24', 0.4)
CHEEK = mat('cheek', '#f3a59a', 0.8)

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

HIP = 2.35
root = part('staff')
body = part('body', root, (0, 0, HIP))
def b_body(bm, i):
    boxf(bm, (0, 0, 0.05), (1.32, 0.78, 0.5), i['pants'], bev=0.08)                  # 엉덩이
    boxf(bm, (0, 0, 0.95), (1.4, 0.8, 1.5), i['shirt'], taper=1.08, bev=0.12)          # 셔츠
    boxf(bm, (0, -0.02, 0.9), (1.46, 0.84, 1.36), i['vest'], taper=1.06, bev=0.1)      # 조끼
    boxf(bm, (0, -0.4, 1.62), (0.36, 0.06, 0.22), i['shirt'])                          # 칼라 V
    for sx in (-1, 1):
        boxf(bm, (sx * 0.24, -0.43, 1.28), (0.07, 0.03, 0.62), i['strap'])              # 목걸이 줄
    boxf(bm, (0, -0.45, 0.88), (0.42, 0.04, 0.3), i['card'])                            # 이름표
    boxf(bm, (0, -0.47, 0.92), (0.3, 0.02, 0.06), i['vest'])                            # 이름표 줄 글씨
    cyl(bm, (0, 0, 1.92), 0.24, 0.26, 0.3, i['skin'])                                    # 목
add(body, b_body, [PANTS, SHIRT, VEST, STRAP, CARD, SKIN])
head = part('head', body, (0, 0, 1.9))
def b_head(bm, i):
    ball(bm, (0, 0, 0.82), 0.78, i['skin'], sq=(1, 0.95, 1.02), smooth=True)
    # 머리카락: 위·뒤를 덮는 반구 + 앞머리
    vs = ball(bm, (0, 0.06, 0.95), 0.84, i['hair'], sq=(1.02, 1.0, 0.95), smooth=True)
    bmesh.ops.delete(bm, geom=[v for v in vs if v.co.z < 0.95 + (0.05 if v.co.y < -0.2 else -0.45)], context='VERTS')
    boxf(bm, (0.12, -0.6, 1.38), (0.95, 0.3, 0.22), i['hair'], bev=0.08)
    for sx in (-1, 1):
        ball(bm, (sx * 0.27, -0.73, 0.86), 0.08, i['eye'], sub=1)
        ball(bm, (sx * 0.43, -0.62, 0.66), 0.1, i['cheek'], sub=1, sq=(1, 0.4, 0.7))
        ball(bm, (sx * 0.78, 0, 0.8), 0.14, i['skin'], sub=1, sq=(0.5, 1, 1))           # 귀
    for k in range(-2, 3):                                                               # 웃는 입 (호)
        boxf(bm, (k * 0.07, -0.76 + abs(k) * 0.01, 0.58 + k * k * 0.018), (0.08, 0.03, 0.05), i['eye'])
add(head, b_head, [SKIN, HAIR, DARK, CHEEK])
for side, sx in (('R', -1), ('L', 1)):   # R = 직원의 오른쪽 = 화면 왼쪽(-x)
    arm = part(f'arm{side}', body, (sx * 0.86, 0, 1.55))
    def b_arm(bm, i): cyl(bm, (0, 0, 0.05), 0.24, 0.21, 1.0, i['shirt'])
    add(arm, b_arm, [SHIRT])
    fore = part(f'forearm{side}', arm, (0, 0, -0.95))
    def b_fore(bm, i):
        cyl(bm, (0, 0, 0.02), 0.19, 0.16, 0.85, i['skin'])
        ball(bm, (0, 0, -0.95), 0.23, i['skin'], sub=1, sq=(1, 0.8, 1.1))
    add(fore, b_fore, [SKIN])
    leg = part(f'leg{side}', root, (sx * 0.36, 0, HIP))
    def b_leg(bm, i):
        cyl(bm, (0, 0, 0), 0.3, 0.26, HIP - 0.25, i['pants'])
        boxf(bm, (0, -0.12, -HIP + 0.16), (0.5, 0.82, 0.32), i['shoe'], bev=0.08)
    add(leg, b_leg, [PANTS, SHOE])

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
    wave_pose()
    cd = bpy.data.cameras.new('cam'); cd.lens = 70
    cam = bpy.data.objects.new('cam', cd); coll.objects.link(cam)
    cam.location = (3.2, -13, 5.2)
    cam.rotation_euler = (Vector((0, 0, 3.3)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sd = bpy.data.lights.new('sun', 'SUN'); sd.energy = 3.2; sd.angle = math.radians(14)
    sun = bpy.data.objects.new('sun', sd); coll.objects.link(sun)
    sun.rotation_euler = Vector((38, 52, -52)).to_track_quat('-Z', 'Y').to_euler()
    w = bpy.data.worlds.new('w'); scene.world = w
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (*lin('#bfe3f5'), 1)
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.6
    bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=30)
    g = bpy.data.meshes.new('ground'); bm.to_mesh(g); bm.free()
    go = bpy.data.objects.new('ground', g); coll.objects.link(go); g.materials.append(mat('pave', '#b4b8bb'))
    scene.view_settings.view_transform = 'Standard'; scene.view_settings.exposure = -0.35
    r = scene.render; r.engine = 'CYCLES'; scene.cycles.samples = 48; scene.cycles.device = 'CPU'
    r.resolution_x, r.resolution_y = 900, 1000; r.filepath = os.path.join(OUT, 'preview-staff.png')
    bpy.ops.render.render(write_still=True)
print('done', OUT)
