# 퍼레이드 크리스마스 장식의 '루돌프' (로우폴리 장난감 느낌): 차들 사이에 끼어 길을 따라 걸어간다
#   python3 tools/blender/reindeer.py <출력 폴더> [--preview]
#   → reindeer.glb (페이지가 three.js로 불러와 다리·목·꼬리를 직접 움직임) + preview-reindeer.png
# 관절마다 따로 된 물체(원점 = 관절 자리)로 만들어 이름으로 찾아 돌린다:
#   reindeer ─ body ─ neck(머리·뿔·코 포함), tail, legFL, legFR, legBL, legBR
# 좌표: z 위, 얼굴이 +x(걸어가는 쪽). 키 약 5 (뿔 끝까지), 몸 길이 약 4. 연갈색 몸, 크림색 뿔·주둥이, 빨간 코·목줄, 금방울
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
FUR, FUR2 = mat('fur', '#d9a074'), mat('fur2', '#c98e63')       # 연갈색 몸 (조금 진한 면도 섞어 깎은 나무 느낌)
CREAM, ANTLER = mat('cream', '#f1dcc0'), mat('antler', '#ead6b8')
NOSE = mat('nose', '#e0302c', 0.35)
COLLAR, BELL = mat('collar', '#e23a36', 0.5), mat('bell', '#f2c230', 0.3)
EYE, HOOF = mat('eye', '#1d1d22', 0.2), mat('hoof', '#5a4a44', 0.6)
try:
    b = NOSE.node_tree.nodes['Principled BSDF']
    b.inputs['Emission Color'].default_value = (*lin('#ff3b30'), 1); b.inputs['Emission Strength'].default_value = 0.6  # 밤에도 보이는 빨간 코
except Exception: pass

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
    for f in bm.faces: f.smooth = False  # 깎은 듯한 면 (사진 속 장난감처럼)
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

root = part('reindeer')
BODY_Z = 2.05
body = part('body', root, (0, 0, BODY_Z))
def b_body(bm, i):
    ball(bm, (0, 0, 0), 1.0, i['fur'], 2, sq=(1.55, 0.78, 0.82), alt=i['fur2'])               # 몸통
    ball(bm, (0.55, 0, -0.45), 0.55, i['cream'], 1, sq=(1.1, 0.75, 0.6))                      # 배·가슴 크림색
add(body, b_body, [FUR, FUR2, CREAM])
# 목·머리 (목 밑동이 관절: 걸을 때 끄덕임)
neck = part('neck', body, (1.05, 0, 0.35))
def b_neck(bm, i):
    rod(bm, (0, 0, 0), (0.35, 0, 1.05), 0.42, 0.34, i['fur'], 7)                              # 목
    ball(bm, (0.5, 0, 1.45), 0.62, i['fur'], 2, sq=(1.1, 0.95, 0.92), alt=i['fur2'])         # 머리
    ball(bm, (1.05, 0, 1.25), 0.36, i['cream'], 1, sq=(1.2, 0.95, 0.85))                     # 주둥이
    ball(bm, (1.42, 0, 1.3), 0.22, i['nose'], 2)                                              # 빨간 코
    for s in (-1, 1):
        ball(bm, (0.8, s * 0.42, 1.62), 0.12, i['eye'], 1)                                   # 눈
        rod(bm, (0.25, s * 0.5, 1.75), (0.1, s * 1.05, 1.95), 0.16, 0.03, i['fur2'], 5)       # 귀
        # 뿔: 굵은 줄기 + 가지 셋
        a0, a1, a2 = (0.35, s * 0.3, 1.95), (0.2, s * 0.55, 2.75), (0.05, s * 0.75, 3.35)
        rod(bm, a0, a1, 0.13, 0.11, i['antler'], 5); rod(bm, a1, a2, 0.11, 0.075, i['antler'], 5)
        rod(bm, (0.27, s * 0.43, 2.35), (0.62, s * 0.55, 2.75), 0.06, 0.04, i['antler'], 5)
        rod(bm, a1, (0.5, s * 0.85, 3.05), 0.06, 0.04, i['antler'], 5)
        rod(bm, (0.12, s * 0.65, 3.05), (-0.25, s * 0.95, 3.4), 0.05, 0.035, i['antler'], 5)
    # 목줄 + 방울
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.47, radius2=0.45, depth=0.22)
    for v in res['verts']: v.co = Vector((0.12 + v.co.x, v.co.y, 0.35 + v.co.z))
    paint({f for v in res['verts'] for f in v.link_faces}, i['collar'])
    rod(bm, (0.6, 0, 0.3), (0.62, 0, 0.0), 0.05, 0.2, i['bell'], 8)
    ball(bm, (0.62, 0, -0.05), 0.08, i['bell'], 1)
add(neck, b_neck, [FUR, FUR2, CREAM, NOSE, EYE, ANTLER, COLLAR, BELL])
tail = part('tail', body, (-1.45, 0, 0.35))
add(tail, lambda bm, i: rod(bm, (0, 0, 0), (-0.25, 0, 0.55), 0.2, 0.06, i['fur'], 5), [FUR])
# 다리 (엉덩이 관절에서 아래로)
for nm, x, y in (('legFL', 0.85, 0.38), ('legFR', 0.85, -0.38), ('legBL', -0.9, 0.4), ('legBR', -0.9, -0.4)):
    leg = part(nm, body, (x, y, -0.35))
    def b_leg(bm, i):
        top = BODY_Z - 0.35
        rod(bm, (0, 0, 0), (0, 0, -top + 0.3), 0.2, 0.13, i['fur'], 6, alt=i['fur2'])
        rod(bm, (0, 0, -top + 0.32), (0, 0, -top), 0.15, 0.17, i['hoof'], 6)                 # 발굽
    add(leg, b_leg, [FUR, FUR2, HOOF])

bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'reindeer.glb'), export_format='GLB', use_selection=False,
                          export_apply=False, export_animations=False, export_yup=True)
print('glb', os.path.getsize(os.path.join(OUT, 'reindeer.glb')))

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
        cam.location = (Vector((math.sin(-a) * 16, -math.cos(a) * 16, 4.0)))
        cam.rotation_euler = (Vector((0.2, 0, 2.4)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        root.rotation_euler = (0, 0, math.radians(-90))  # 얼굴(+x)이 화면 왼쪽을 보게 돌려서 사진처럼
        scene.camera = cam
        r.filepath = os.path.join(OUT, f'view-{name}.png'); paths.append(r.filepath)
        bpy.ops.render.render(write_still=True)
    from PIL import Image
    ims = [Image.open(q) for q in paths]
    sheet = Image.new('RGB', (sum(i.width for i in ims), ims[0].height), 'white')
    x = 0
    for im in ims: sheet.paste(im, (x, 0)); x += im.width
    sheet.save(os.path.join(OUT, 'preview-reindeer.png'))
    for q in paths: os.remove(q)
print('done', OUT)
