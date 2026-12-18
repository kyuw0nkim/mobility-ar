# 퍼레이드 숨은 기능의 '과학관 선생님' 캐릭터 (똥머리): 아파트를 3번 터치하면 걸어 나와 손을 흔든다
#   python3 tools/blender/staff.py <출력 폴더> [--preview] [--gif]
#   → staff.glb (뼈대로 움직이는 캐릭터 + 동작 idle·walk·wave, Node의 npx로 meshopt 압축)
#     --preview: preview-staff.png (앞·3/4·옆·뒤 + 손 흔드는 자세)   --gif: preview-wave.gif (손 흔드는 동작)
# 캐릭터 시트(점토 인형 느낌): 큰 머리, 갈색 앞머리 + 똥머리(규원 요청으로 긴 머리 대신), 하늘색 반팔 셔츠 + 회색 넥타이,
#   남색 통 넓은 바지(밑단 접음), 검은 신발. 색은 시트의 Material/Color 값.
# 좌표: z 위, 얼굴이 -y(카메라 쪽), 키 약 4.3. 캐릭터의 오른쪽(R) = -x (화면 왼쪽)
# 뼈대: root ─ hips ─ spine ─ head ─ hair(똥머리 흔들림)
#                          ├ upperarm.R ─ forearm.R ─ hand.R   (L도 같음)
#             └ thigh.R ─ shin.R  (L도 같음)
# 동작(glTF 애니메이션): idle(가만히 숨쉬기), walk(제자리 걷기, 두 걸음 0.75초), wave(오른손 들어 흔들기, 1초)
import bpy, bmesh, math, sys, os
from mathutils import Vector, Matrix, Quaternion

args = [a for a in sys.argv[1:] if not a.startswith('--')]
OUT = args[0] if args else 'out'
PREVIEW, GIF = '--preview' in sys.argv, '--gif' in sys.argv
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
coll = scene.collection
FPS = 24
scene.render.fps = FPS

def lin(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
MATS = {}
def mat(name, hexcol, rough=0.75):
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name)
    try: m.use_nodes = True
    except Exception: pass
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*lin(hexcol), 1)
    b.inputs['Roughness'].default_value = rough
    MATS[name] = m
    return m
# 시트의 색
SKIN = mat('skin', '#F6DCC8', 0.65)
HAIR = mat('hair', '#6B4D3E', 0.7)
SHIRT = mat('shirt', '#C3D4EE', 0.75)
TIE = mat('tie', '#7A7A7A', 0.7)
PANTS = mat('pants', '#29304B', 0.85)
SHOES = mat('shoes', '#1F1F1F', 0.6)
EYE = mat('eye', '#141414', 0.25)
MLIST = [SKIN, HAIR, SHIRT, TIE, PANTS, SHOES, EYE]
COLOR = {m.name: m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value[:3] for m in MLIST}
# 녹여 붙인 몸은 한 재질(점토) + 점마다 색(Color Attribute): 색 경계가 계단처럼 깨지지 않고 부드럽게 바뀜
def vcmat(name, rough):
    m = bpy.data.materials.new(name)
    nt = m.node_tree; b = nt.nodes['Principled BSDF']; b.inputs['Roughness'].default_value = rough
    a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'Col'
    nt.links.new(a.outputs['Color'], b.inputs['Base Color'])
    return m
CLAY, GLOSS = vcmat('clay', 0.72), vcmat('eye', 0.25)
MI = {m.name: i for i, m in enumerate(MLIST)}

# ---------- 모양 만들기: 조각마다 bmesh → (부드럽게 나누기) → 한 메시로 합치며 뼈 무게를 매김 ----------
PARTS = []   # (verts, faces, mat_index, weight_fn, group)
# group: 같은 무리끼리는 나중에 한 덩어리로 녹여 붙임(복셀 리메시 → 매끈하게 → 면 줄이기). None은 그대로 (눈·넥타이·깃)
def piece(build, m, weights, sub=1, group='body'):
    bm = bmesh.new()
    build(bm)
    me = bpy.data.meshes.new('tmp'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('tmp', me); coll.objects.link(o)
    if sub:
        md = o.modifiers.new('s', 'SUBSURF'); md.levels = sub; md.render_levels = sub
    dg = bpy.context.evaluated_depsgraph_get()
    ev = o.evaluated_get(dg); m2 = ev.to_mesh()
    vs = [tuple(v.co) for v in m2.vertices]
    fs = [tuple(p.vertices) for p in m2.polygons]
    ev.to_mesh_clear()
    bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    PARTS.append((vs, fs, MI[m.name], weights, group))

def loft(bm, rings, seg=10, cap=(True, True), frame=None):
    """rings: [(center, rx, ry)] 아래→위 (또는 길을 따라). frame(i) → (u, v) 단면 축 (없으면 x, y)"""
    vs = []
    for i, (c, rx, ry) in enumerate(rings):
        u, v = frame(i) if frame else (Vector((1, 0, 0)), Vector((0, 1, 0)))
        c = Vector(c)
        vs.append([bm.verts.new(c + u * (rx * math.cos(2 * math.pi * k / seg)) + v * (ry * math.sin(2 * math.pi * k / seg))) for k in range(seg)])
    for a, b in zip(vs, vs[1:]):
        for k in range(seg): bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
    if cap[0]: bm.faces.new(list(reversed(vs[0])))
    if cap[1]: bm.faces.new(vs[-1])
    return vs
def blob(bm, c, s, seg=12, rings=8):
    """둥근 덩어리 (타원체)"""
    r = bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1)
    for v in r['verts']: v.co = Vector((c[0] + v.co.x * s[0], c[1] + v.co.y * s[1], c[2] + v.co.z * s[2]))
    return r['verts']
def rbox(bm, c, s, bev=0.3):
    r = bmesh.ops.create_cube(bm, size=1)
    for v in r['verts']: v.co = Vector((c[0] + v.co.x * s[0], c[1] + v.co.y * s[1], c[2] + v.co.z * s[2]))
    es = list({e for v in r['verts'] for e in v.link_edges})
    bmesh.ops.bevel(bm, geom=es, offset=bev, segments=2, profile=0.5, clamp_overlap=True, affect='EDGES')

def smooth(a, b, x):
    t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
def W(name):
    return lambda p: {name: 1.0}
def side(x):
    return 'R' if x < 0 else 'L'

# 키 4.3 기준 비율 (시트 앞모습에서 잰 값)
HEAD_C = Vector((0, 0, 3.42)); HEAD_R = (0.78, 0.7, 0.74)
SHOULDER_Z, WAIST_Z, KNEE_Z = 2.48, 1.92, 0.95

# 신발
for sx in (-1, 1):
    piece(lambda bm, sx=sx: rbox(bm, (sx * 0.34, -0.08, 0.14), (0.46, 0.7, 0.28), 0.12), SHOES, W(f'shin.{side(sx)}'))
# 바지 다리 (통 넓게, 밑단 접음)
def legw(p):
    s = side(p[0]); t = smooth(KNEE_Z - 0.15, KNEE_Z + 0.15, p[2]); h = smooth(1.45, 1.75, p[2])
    return {f'shin.{s}': 1 - t, f'thigh.{s}': t * (1 - h), 'hips': t * h}
for sx in (-1, 1):
    x = sx * 0.33
    piece(lambda bm, x=x: loft(bm, [((x, 0, 0.24), 0.28, 0.28), ((x, 0, 0.6), 0.28, 0.28), ((x, 0, 1.2), 0.29, 0.29),
                                     ((x * 0.85, 0, 1.6), 0.33, 0.33), ((x * 0.6, 0, 1.75), 0.34, 0.36)], seg=12), PANTS, legw)
    piece(lambda bm, x=x: loft(bm, [((x, 0, 0.24), 0.3, 0.3), ((x, 0, 0.34), 0.31, 0.31), ((x, 0, 0.44), 0.3, 0.3)],
                               seg=12, cap=(True, True)), PANTS, W(f'shin.{side(x)}'))   # 접은 밑단
# 엉덩이 + 허리띠
piece(lambda bm: loft(bm, [((0, 0, 1.4), 0.5, 0.36), ((0, 0, 1.62), 0.6, 0.4), ((0, 0, 1.98), 0.6, 0.39)], seg=14), PANTS, legw)
piece(lambda bm: loft(bm, [((0, 0, 1.86), 0.62, 0.41), ((0, 0, 1.99), 0.62, 0.41)], seg=14, cap=(True, True)), PANTS, W('hips'), sub=0)
# 셔츠 몸통 (짧고 둥글게)
def torsow(p):
    t = smooth(1.95, 2.25, p[2]); return {'hips': 1 - t, 'spine': t}
piece(lambda bm: loft(bm, [((0, 0, 1.8), 0.56, 0.37), ((0, 0, 2.1), 0.55, 0.38), ((0, 0, 2.42), 0.57, 0.38),
                           ((0, 0, 2.58), 0.46, 0.33), ((0, 0, 2.66), 0.2, 0.17)], seg=14), SHIRT, torsow)
# 깃 (넥타이 양옆 세모 깃)
for sx in (-1, 1):
    def collar(bm, sx=sx):
        a = bm.verts.new((sx * 0.02, -0.33, 2.53)); b = bm.verts.new((sx * 0.24, -0.28, 2.66)); c = bm.verts.new((sx * 0.21, -0.3, 2.44))
        a2 = bm.verts.new((sx * 0.02, -0.29, 2.53)); b2 = bm.verts.new((sx * 0.24, -0.24, 2.66)); c2 = bm.verts.new((sx * 0.21, -0.26, 2.44))
        bm.faces.new((a, b, c) if sx > 0 else (a, c, b)); bm.faces.new((a2, c2, b2) if sx > 0 else (a2, b2, c2))
        for p, q in ((a, b), (b, c), (c, a)):
            p2, q2 = {a: a2, b: b2, c: c2}[p], {a: a2, b: b2, c: c2}[q]
            bm.faces.new((p, q, q2, p2) if sx < 0 else (q, p, p2, q2))
    piece(collar, SHIRT, W('spine'), sub=1, group=None)
# 넥타이 (매듭 + 길쭉한 끝)
def tie(bm):
    rbox(bm, (0, -0.35, 2.56), (0.11, 0.07, 0.1), 0.03)
    pts = [(2.5, 0.05), (2.36, 0.07), (2.16, 0.085), (2.06, 0.06), (2.0, 0.0)]
    top = []; bot = []
    for z, w in pts:
        yy = -0.37 - 0.02 * (2.5 - z)
        top.append((bm.verts.new((-w, yy, z)), bm.verts.new((w, yy, z))))
        bot.append((bm.verts.new((-w, yy + 0.035, z)), bm.verts.new((w, yy + 0.035, z))))
    for (a, b), (c, d) in zip(top, top[1:]):
        if a is not c: bm.faces.new((a, b, d, c) if c is not d else (a, b, c))
    for (a, b), (c, d) in zip(bot, bot[1:]):
        bm.faces.new((a, c, d, b))
    for k in range(len(pts) - 1):
        bm.faces.new((top[k][0], top[k + 1][0], bot[k + 1][0], bot[k][0]))
        bm.faces.new((top[k][1], bot[k][1], bot[k + 1][1], top[k + 1][1]))
    bm.faces.new((top[0][0], bot[0][0], bot[0][1], top[0][1]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.001)
piece(tie, TIE, W('spine'), sub=0, group=None)
# 목
piece(lambda bm: loft(bm, [((0, 0, 2.55), 0.14, 0.13), ((0, 0, 2.8), 0.14, 0.13)], seg=10), SKIN,
      lambda p: {'spine': 1 - smooth(2.6, 2.75, p[2]), 'head': smooth(2.6, 2.75, p[2])})

# 팔: 반팔 소매(접은 단) + 팔 + 벙어리장갑 같은 손
ARM = {}
for sx in (-1, 1):
    s = side(sx)
    sh = Vector((sx * 0.6, 0, SHOULDER_Z)); el = Vector((sx * 0.75, 0.0, 2.05)); wr = Vector((sx * 0.84, -0.02, 1.7)); hd = Vector((sx * 0.87, -0.03, 1.49))
    ARM[s] = (sh, el, wr, hd)
    def armw(p, s=s, sh=sh, el=el, wr=wr):
        z = p[2]
        a = smooth(el.z - 0.1, el.z + 0.1, z); b = smooth(wr.z - 0.08, wr.z + 0.06, z)
        return {f'upperarm.{s}': a, f'forearm.{s}': (1 - a) * b, f'hand.{s}': (1 - b)}
    def armpath(t, sh=sh, el=el, wr=wr):
        return sh.lerp(el, t / 0.5) if t < 0.5 else el.lerp(wr, (t - 0.5) / 0.5)
    piece(lambda bm, ap=armpath: loft(bm, [(ap(t), r, r) for t, r in ((0.3, 0.14), (0.5, 0.135), (0.75, 0.13), (1.0, 0.12))], seg=10), SKIN, armw, group=f'arm{s}')
    piece(lambda bm, sh=sh, el=el: loft(bm, [(sh.lerp(el, 0.0) + Vector((0, 0, 0.06)), 0.2, 0.2), (sh.lerp(el, 0.35), 0.21, 0.2),
                                             (sh.lerp(el, 0.62), 0.19, 0.18)], seg=12), SHIRT, armw)          # 소매
    piece(lambda bm, sh=sh, el=el: loft(bm, [(sh.lerp(el, 0.56), 0.205, 0.195), (sh.lerp(el, 0.68), 0.205, 0.195)],
                                        seg=12, cap=(True, True)), SHIRT, armw, sub=1)                       # 소매 접은 단
    def hand(bm, hd=hd, sx=sx):
        blob(bm, hd, (0.16, 0.14, 0.19), 10, 8)                                 # 손바닥(벙어리장갑)
        blob(bm, hd + Vector((-sx * 0.12, -0.06, 0.05)), (0.07, 0.065, 0.09), 8, 6)  # 엄지 (몸 쪽·앞)
    piece(hand, SKIN, W(f'hand.{s}'), group=f'arm{s}')

# 머리(얼굴): 둥글고 아래가 살짝 넓은 점토 얼굴
def headshape(bm):
    vs = blob(bm, HEAD_C, HEAD_R, 16, 12)
    for v in vs:
        d = v.co - HEAD_C
        if d.z < 0: v.co.x *= 1 + 0.06 * (-d.z / HEAD_R[2])   # 볼이 살짝 통통
        if d.y < 0: v.co.y = HEAD_C.y + d.y * 0.92            # 얼굴 앞은 조금 평평
piece(headshape, SKIN, W('head'))
for sx in (-1, 1):
    piece(lambda bm, sx=sx: blob(bm, (sx * 0.27, -0.6, 3.3), (0.07, 0.04, 0.1), 10, 8), EYE, W('head'), group=None)   # 눈 (세로 타원)
    piece(lambda bm, sx=sx: blob(bm, (sx * 0.77, 0.0, 3.3), (0.09, 0.13, 0.15), 8, 6), SKIN, W('head'))   # 귀
piece(lambda bm: blob(bm, (0, -0.65, 3.17), (0.04, 0.03, 0.03), 8, 6), SKIN, W('head'), sub=0)             # 코

# ---------- 머리카락 ----------
CAP_C = HEAD_C + Vector((0, 0.04, 0.07)); CAP_R = (0.84, 0.77, 0.8)
def cap(bm):
    vs = blob(bm, CAP_C, CAP_R, 18, 12)
    kill = []
    for f in bm.faces:
        c = f.calc_center_median() - CAP_C
        ang = math.degrees(math.atan2(c.x, -c.y))   # 0 = 앞
        if abs(ang) < 64 and c.z < 0.42: kill.append(f)   # 얼굴 드러나는 곳
        elif abs(ang) < 118 and c.z < -0.08: kill.append(f)   # 귀 아래 옆머리 (똥머리로 다 올려 묶음)
        elif c.z < -0.5: kill.append(f)                   # 아래 (목덜미)
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.05)
piece(cap, HAIR, W('head'))
# 앞머리: 이마를 덮는 둥근 가닥들 (눈썹 위에서 뚝 끊김)
for k in range(8):
    x = -0.6 + k * (1.2 / 7)
    def bang(bm, x=x, k=k):
        L = 3.47 + 0.03 * math.sin(k * 2.3)   # 끝 높이 조금씩 다르게
        pts = []
        for i in range(7):
            t = i / 6
            z = 3.98 + (L - 3.98) * t
            dz = (z - CAP_C.z) / CAP_R[2]
            rr = math.sqrt(max(0.02, 1 - dz * dz - (x / CAP_R[0]) ** 2 * 0.9))
            y = CAP_C.y - CAP_R[1] * rr - 0.02 - 0.03 * math.sin(t * math.pi)
            pts.append(Vector((x * (1 + 0.06 * t), y, z)))
        rings = [(p, 0.105 * (1 - 0.35 * (i / 6) ** 3), 0.05) for i, p in enumerate(pts)]
        loft(bm, rings, seg=8)
    piece(bang, HAIR, W('head'))
# 얼굴 옆 짧은 잔머리 (귀 앞으로 턱까지). 나머지 머리는 위로 올려 똥머리
def hairw(p):
    return {'head': 1.0}
LOCKS = [(-60, 3.02, 0.4), (60, 3.02, 2.2)]
for ang, zend, ph in LOCKS:
    def lock(bm, ang=ang, zend=zend, ph=ph):
        a = math.radians(ang)
        n = Vector((math.sin(a), -math.cos(a) * 0.92, 0)).normalized()   # 바깥 방향
        tg = Vector((math.cos(a), math.sin(a), 0))                       # 옆 방향
        N = 11; rings = []; frames = []
        for i in range(N):
            s = i / (N - 1)
            z = 3.9 + (zend - 3.9) * s
            dz = (z - CAP_C.z) / CAP_R[2]
            rc = 0.8 * math.sqrt(max(0.0, 1 - dz * dz))                       # 이 높이의 머리 둘레
            th = (0.09 + 0.03 * math.sin(s * math.pi)) * (1 - 0.55 * smooth(0.8, 1, s))
            w = (0.17 + 0.04 * math.sin(s * math.pi)) * (1 - 0.7 * smooth(0.75, 1, s))   # 끝은 둥글게 모임
            R = max(rc + th * 0.55, 0.7 + 0.1 * smooth(3.4, 2.9, z))
            wav = math.sin(s * math.pi * 3.4 + ph) * 0.045 * smooth(0.3, 0.7, s)
            lat = math.sin(s * math.pi * 2.6 + ph * 1.7) * 0.05 * smooth(0.35, 0.8, s)
            c = Vector((0, 0, z)) + n * (R + wav) + tg * lat
            # 어깨 아래로는 어깨 뒤로 넘김 (팔이 머리카락 앞에 오게)
            back = smooth(3.0, 2.6, z)
            c.y = c.y * (1 - back) + max(c.y, 0.3 + 0.1 * abs(math.cos(a))) * back
            if abs(c.x) > 0.84: c.x = math.copysign(0.84 + (abs(c.x) - 0.84) * 0.3, c.x)
            rings.append((c, w, th)); frames.append((tg, n))
        # 끝이 살짝 안으로 말림
        c, w, th = rings[-1]; rings[-1] = (c - n * 0.06 + Vector((0, 0, 0.04)), w, th)
        loft(bm, rings, seg=8, frame=lambda i: frames[i])
    piece(lock, HAIR, hairw)

# 똥머리: 정수리 조금 뒤에 둥근 머리 뭉치 + 감아 올린 결 + 하늘색 머리끈. hair 뼈로 통통 흔들림
BUN = Vector((0, 0.16, 4.36))
def bun(bm):
    vs = blob(bm, BUN, (0.4, 0.38, 0.34), 16, 10)
    for v in vs:   # 감아 올린 결: 둘레를 따라 비스듬한 홈
        d = v.co - BUN
        ang = math.atan2(d.y, d.x)
        k = 1 + 0.05 * math.sin(ang * 3 + d.z * 9)
        v.co = BUN + Vector((d.x * k, d.y * k, d.z))
piece(bun, HAIR, W('hair'))
piece(lambda bm: loft(bm, [(BUN + Vector((0, 0, -0.33)), 0.27, 0.25), (BUN + Vector((0, 0, -0.22)), 0.3, 0.28)], seg=14), SHIRT,
      lambda p: {'hair': 0.6, 'head': 0.4})   # 머리끈
piece(lambda bm: loft(bm, [(Vector((0, 0.12, 3.9)), 0.32, 0.3), (BUN + Vector((0, 0, -0.3)), 0.24, 0.22)], seg=12), HAIR,
      lambda p: {'head': 1 - smooth(4.0, 4.1, p[2]), 'hair': smooth(4.0, 4.1, p[2])})   # 끈 아래 모인 머리

# ---------- 한 메시로 합치기 + 무게 ----------
# 조각 사이가 이음매 없이 자연스럽게 이어지도록: 무리마다 복셀 리메시(한 덩어리 표면) → 부드럽게 → 면 줄이기.
# 새 표면의 색·뼈 무게는 가장 가까운 원래 조각에서 가져오고, 무게는 이웃끼리 조금 섞어 관절이 부드럽게 굽게 함
import numpy as np
from mathutils.bvhtree import BVHTree
VOXEL, KEEP = 0.02, {'body': 0.09, 'armR': 0.2, 'armL': 0.2}
verts, faces, fmat, wts, vcol = [], [], [], [], []
def emit(vs, fs, ms, ws, cs):
    o = len(verts); verts.extend(vs); faces.extend(tuple(i + o for i in f) for f in fs); fmat.extend(ms); wts.extend(ws); vcol.extend(cs)
def norm(w):
    w = {k: x for k, x in w.items() if x > 1e-3}; t = sum(w.values()); return {k: x / t for k, x in w.items()}
groups = {}
for prt in PARTS: groups.setdefault(prt[4], []).append(prt)
for g, parts in groups.items():
    if g is None:
        for vs, fs, mi, wf, _ in parts: emit(vs, fs, [1 if mi == MI['eye'] else 0] * len(fs), [norm(wf(v)) for v in vs], [COLOR[MLIST[mi].name]] * len(vs))
        continue
    sv, sf, owner = [], [], []
    for k, (vs, fs, mi, wf, _) in enumerate(parts):
        o = len(sv); sv += vs; sf += [tuple(i + o for i in f) for f in fs]; owner += [k] * len(fs)
    sme = bpy.data.meshes.new('src'); sme.from_pydata(sv, [], sf); sme.update()
    so = bpy.data.objects.new('src', sme); coll.objects.link(so)
    m1 = so.modifiers.new('r', 'REMESH'); m1.mode = 'VOXEL'; m1.voxel_size = VOXEL
    m2 = so.modifiers.new('s', 'LAPLACIANSMOOTH'); m2.lambda_factor = 0.6; m2.iterations = 6; m2.use_volume_preserve = True
    m3 = so.modifiers.new('d', 'DECIMATE'); m3.ratio = KEEP[g]
    ev = so.evaluated_get(bpy.context.evaluated_depsgraph_get()); rm = ev.to_mesh()
    nv = [tuple(v.co) for v in rm.vertices]; nf = [tuple(p.vertices) for p in rm.polygons]
    ev.to_mesh_clear(); bpy.data.objects.remove(so); bpy.data.meshes.remove(sme)
    bvh = BVHTree.FromPolygons(sv, sf)
    own_v = [owner[bvh.find_nearest(Vector(v))[2]] for v in nv]
    names = sorted({k for v, k in zip(nv, own_v) for k in parts[k][3](v)})
    Wm = np.zeros((len(nv), len(names)))
    for i, (v, k) in enumerate(zip(nv, own_v)):
        for bn, x in norm(parts[k][3](v)).items(): Wm[i, names.index(bn)] = x
    # 이웃끼리 무게 섞기 (겨드랑이·허리·목처럼 녹아 붙은 곳이 찢어지지 않고 부드럽게 늘어나게)
    ea = np.array([(f[j], f[(j + 1) % len(f)]) for f in nf for j in range(len(f))])
    for _ in range(4):
        acc = np.zeros_like(Wm); cnt = np.zeros(len(nv))
        np.add.at(acc, ea[:, 0], Wm[ea[:, 1]]); np.add.at(cnt, ea[:, 0], 1)
        Wm = 0.5 * Wm + 0.5 * acc / np.maximum(cnt, 1)[:, None]
    emit(nv, nf, [0] * len(nf), [norm({names[j]: Wm[i, j] for j in range(len(names))}) for i in range(len(nv))], [COLOR[MLIST[parts[k][2]].name] for k in own_v])
me = bpy.data.meshes.new('staffBody')
me.from_pydata(verts, [], faces)
for m in (CLAY, GLOSS): me.materials.append(m)
for p, mi in zip(me.polygons, fmat): p.material_index = mi; p.use_smooth = True
ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
for i, c in enumerate(vcol): ca.data[i].color = (*c, 1)
me.update()
body = bpy.data.objects.new('staffBody', me); coll.objects.link(body)
print('tris', sum(len(p.vertices) - 2 for p in me.polygons), 'verts', len(me.vertices))

# ---------- 뼈대 ----------
ad = bpy.data.armatures.new('rig')
rig = bpy.data.objects.new('staff', ad); coll.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
def bone(name, h, t, parent=None, roll=0):
    b = ad.edit_bones.new(name); b.head = h; b.tail = t; b.roll = roll
    if parent: b.parent = ad.edit_bones[parent]; b.use_connect = False
bone('root', (0, 0, 0), (0, -0.4, 0))
bone('hips', (0, 0, 1.72), (0, 0, 2.02), 'root')
bone('spine', (0, 0, 2.02), (0, 0, 2.6), 'hips')
bone('head', (0, 0, 2.66), (0, 0, 3.7), 'spine')
bone('hair', (0, 0.14, 4.02), (0, 0.18, 4.7), 'head')
for s, (sh, el, wr, hd) in ARM.items():
    bone(f'upperarm.{s}', sh, el, 'spine'); bone(f'forearm.{s}', el, wr, f'upperarm.{s}'); bone(f'hand.{s}', wr, hd - (wr - hd) * 0.3, f'forearm.{s}')
for s, x in (('R', -0.33), ('L', 0.33)):
    bone(f'thigh.{s}', (x, 0, 1.72), (x, 0, KNEE_Z), 'hips'); bone(f'shin.{s}', (x, 0, KNEE_Z), (x, 0, 0.12), f'thigh.{s}')
bpy.ops.object.mode_set(mode='OBJECT')
BONES = [b.name for b in ad.bones]
for b in BONES:
    if b == 'root': continue
    g = body.vertex_groups.new(name=b)
for i, w in enumerate(wts):
    for k, x in sorted(w.items(), key=lambda kv: -kv[1])[:4]: body.vertex_groups[k].add([i], x, 'REPLACE')   # 한 점에 뼈 4개까지
body.parent = rig
md = body.modifiers.new('rig', 'ARMATURE'); md.object = rig

# ---------- 동작 ----------
# 회전은 '쉬는 자세 기준 장면 축'으로 적는다: {뼈: [(축, 각도°), ...]} → 뼈 지역 쿼터니언으로 바꿈
AX = {'x': Vector((1, 0, 0)), 'y': Vector((0, 1, 0)), 'z': Vector((0, 0, 1))}
def setpose(rot, loc=None):
    for pb in rig.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        q = Quaternion()
        for ax, deg in rot.get(pb.name, []):
            q = Quaternion(AX[ax] if isinstance(ax, str) else Vector(ax), math.radians(deg)) @ q
        R = pb.bone.matrix_local.to_3x3()
        pb.rotation_quaternion = (R.inverted() @ q.to_matrix() @ R).to_quaternion()
        pb.location = (0, 0, 0)
        if loc and pb.name in loc:
            pb.location = R.inverted() @ Vector(loc[pb.name])
def key(frame):
    for pb in rig.pose.bones:
        pb.keyframe_insert('rotation_quaternion', frame=frame)
        pb.keyframe_insert('location', frame=frame)

def P_idle(t):   # 4초에 한 번 숨쉬기
    b = math.sin(2 * math.pi * t / 4)
    return {'spine': [('x', -1.2 * b)], 'head': [('y', 2.5 * math.sin(2 * math.pi * t / 4 + 1)), ('x', 1.0 * b)],
            'upperarm.R': [('y', 6 + 1.5 * b)], 'upperarm.L': [('y', -6 - 1.5 * b)],
            'forearm.R': [('x', -6)], 'forearm.L': [('x', -6)], 'hair': [('x', 1.5 * b)]}, {'hips': (0, 0, 0.008 * b)}
def P_walk(t, T=0.75):   # 두 걸음 = T초. 다리 앞(-y)뒤로, 무릎은 뒤로 접힘, 팔은 반대로
    p = 2 * math.pi * t / T
    sw = math.sin(p)
    kneeR = max(0, math.sin(p - 1.3)) * 32; kneeL = max(0, math.sin(p + math.pi - 1.3)) * 32
    return {'thigh.R': [('x', -26 * sw)], 'thigh.L': [('x', 26 * sw)],
            'shin.R': [('x', kneeR)], 'shin.L': [('x', kneeL)],
            'upperarm.R': [('x', 22 * sw), ('y', 7)], 'upperarm.L': [('x', -22 * sw), ('y', -7)],
            'forearm.R': [('x', -14 - 8 * max(0, -sw))], 'forearm.L': [('x', -14 - 8 * max(0, sw))],
            'spine': [('z', -4 * sw), ('x', -3)], 'head': [('z', 3 * sw), ('y', 2 * math.sin(p))],
            'hair': [('x', 5 * math.sin(2 * p - 0.8)), ('y', -4 * sw)]}, {'hips': (0, 0, 0.06 * abs(math.cos(p)))}
def P_wave(t, T=1.0):    # 오른손(-x)을 들어 팔꿈치 위로 세우고 좌우로 흔들기. 고개·몸이 살짝 따라 갸웃
    p = 2 * math.pi * t / T
    s = math.sin(p)
    up = Quaternion(AX['z'], math.radians(22)) @ Quaternion(AX['y'], math.radians(108 + 3 * s))
    fa = tuple(up.inverted() @ Vector((0, 1, 0)))   # 팔꿈치 축: 몸 앞면(카메라 쪽 평면)에서 흔들리게
    return {'upperarm.R': [('y', 108 + 3 * s), ('z', 22)],
            'forearm.R': [(fa, 26 + 28 * s)],
            'hand.R': [(fa, 14 * math.sin(p - 0.7))],
            'upperarm.L': [('y', -7), ('x', -4)], 'forearm.L': [('x', -8)],
            'spine': [('y', 3 + 1.5 * s)], 'head': [('y', -7 - 3 * math.sin(p - 0.5)), ('x', -3)],
            'hair': [('y', 6 * math.sin(p - 1.2))]}, {'hips': (0, 0, 0.015 * abs(s))}

rig.animation_data_create()
CLIPS = [('idle', P_idle, 4.0), ('walk', P_walk, 0.75), ('wave', P_wave, 1.0)]
for name, fn, T in CLIPS:
    act = bpy.data.actions.new(name); act.use_fake_user = True
    rig.animation_data.action = act
    n = round(T * FPS)
    for f in range(n + 1):
        rot, loc = fn(f / FPS)
        setpose(rot, loc); key(f)
    tr = rig.animation_data.nla_tracks.new(); tr.name = name
    tr.strips.new(name, 0, act)
    rig.animation_data.action = None
setpose({})

bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'staff.glb'), export_format='GLB', use_selection=False,
                          export_apply=False, export_animations=True, export_animation_mode='NLA_TRACKS',
                          export_yup=True, export_skins=True, export_vertex_color='ACTIVE', export_def_bones=False, export_optimize_animation_size=True,
                          export_force_sampling=True, export_frame_step=1)
# 크기 줄이기 (750KB → 150KB): meshopt 압축 (페이지는 MeshoptDecoder로 읽음). npx가 없으면 그대로 둠
import subprocess
gl = os.path.join(OUT, 'staff.glb')
try:
    subprocess.run(['npx', '--yes', '@gltf-transform/cli@4', 'meshopt', gl, gl], check=True, capture_output=True)
except Exception as e:
    print('meshopt 압축 못 함 (그대로 씀):', e)
print('glb', os.path.getsize(gl))

# ---------- 미리보기 ----------
def stage(w, h):
    cd = bpy.data.cameras.new('cam'); cd.lens = 85
    cam = bpy.data.objects.new('cam', cd); coll.objects.link(cam)
    cam.location = (0, -17, 3.2)
    cam.rotation_euler = (Vector((0, 0, 2.25)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    sd = bpy.data.lights.new('sun', 'SUN'); sd.energy = 3.0; sd.angle = math.radians(20)
    sun = bpy.data.objects.new('sun', sd); coll.objects.link(sun)
    sun.rotation_euler = Vector((30, 45, -50)).to_track_quat('-Z', 'Y').to_euler()
    wo = bpy.data.worlds.new('w'); scene.world = wo
    wo.node_tree.nodes['Background'].inputs['Color'].default_value = (*lin('#f3e3d8'), 1)
    wo.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=30)
    g = bpy.data.meshes.new('ground'); bm.to_mesh(g); bm.free()
    go = bpy.data.objects.new('ground', g); coll.objects.link(go); g.materials.append(mat('floor', '#f1ddd0'))
    scene.view_settings.view_transform = 'Standard'; scene.view_settings.exposure = -0.2
    r = scene.render; r.engine = 'CYCLES'; scene.cycles.samples = 24; scene.cycles.device = 'CPU'
    scene.cycles.use_denoising = False
    r.resolution_x, r.resolution_y = w, h
    return r
if PREVIEW or GIF:
    from PIL import Image
    for tr in rig.animation_data.nla_tracks: tr.mute = True   # 미리보기는 손으로 자세를 잡음
    r = stage(520, 960)
    def shot(path, ang, pose=None):
        rig.rotation_euler = (0, 0, math.radians(ang))
        rot, loc = pose if pose else ({}, None)
        setpose(rot, loc); bpy.context.view_layer.update()
        r.filepath = path; bpy.ops.render.render(write_still=True)
        return Image.open(path).convert('RGB')
    if PREVIEW:
        views = [('front', 0, None), ('three', -35, None), ('side', -90, None), ('back', 180, None),
                 ('wave', 0, P_wave(0.25)), ('wave2', -25, P_wave(0.75)), ('walk', -60, P_walk(0.2))]
        ims = []
        for name, ang, pz in views:
            q = os.path.join(OUT, f'view-{name}.png'); ims.append(shot(q, ang, pz)); os.remove(q)
        sheet = Image.new('RGB', (sum(i.width for i in ims), ims[0].height), 'white')
        x = 0
        for im in ims: sheet.paste(im, (x, 0)); x += im.width
        sheet.save(os.path.join(OUT, 'preview-staff.png'))
    if GIF:
        r.resolution_x, r.resolution_y = 360, 600; scene.cycles.samples = 12
        fr = []
        for i in range(12):
            q = os.path.join(OUT, f'g{i}.png'); fr.append(shot(q, -15, P_wave(i / 12))); os.remove(q)
        fr[0].save(os.path.join(OUT, 'preview-wave.gif'), save_all=True, append_images=fr[1:], duration=1000 // 12, loop=0)
print('done', OUT)
