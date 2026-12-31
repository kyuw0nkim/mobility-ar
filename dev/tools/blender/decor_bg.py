# 퍼레이드 날씨·장식 겹 (관리자에서 켜고 끄는 눈·비·크리스마스): 배경 장면(parade_bg.py) 위에 장식만 얹어 렌더
#   python3 tools/blender/decor_bg.py <출력 폴더> [--time=morning|day|sunset|night] [--scale=배율] [--only=snow,rain,xmas,newyear]
#   → decor-<장식>-bg-<때>.webp (배경 그림 위·차 아래), decor-snow-fg-<때>.webp (앞 나무·덤불 위의 눈) + decor.json (반짝이 전구 자리)
# 원래 장면은 모두 '구멍(holdout)'으로 두고 장식만 보이게 렌더 → 투명 PNG. 원래 물체는 빛·그림자·가림에는 그대로 쓰여서
# 장식이 배경 그림과 같은 빛을 받고, 앞에 있는 가로등·나무 뒤로 알맞게 숨는다.
#   눈: 위를 향한 면(땅·인도·나무·지붕·산·과학관 공)에 소복한 눈 + 연석 옆 눈 더미 (차도 가운데는 비움)
#   비: 젖은 차도·인도(반쯤 비치는 어두운 물기, 차선은 그대로 보임) + 물웅덩이(하늘이 비침)
#   크리스마스: 과학관 앞 큰 트리 둘(장식 공·전구·별·선물 상자) + 가로등 화환 + 가로등 사이 전구 줄
#   새해: 과학관 오른쪽 옆 큰 복주머니(福·매듭끈·색동) + 금화 더미
# 날리는 눈·빗줄기·걷는 루돌프와 양은 페이지(show-decor.js)가 그린다
import bpy, bmesh, math, random, sys, os, json
from mathutils import Vector, noise

HERE = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv[1:] if not a.startswith('--')]
OUT = os.path.abspath(args[0] if args else 'out')
TIME_ARG = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--time=')), 'day')
SCALE_ARG = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--scale=')), None)
# 배경 그림(2880×1200) 대비 크기. 눈·비는 윤곽이 부드러워 절반이면 되고, 트리는 장식이 작아 배경과 같은 크기라야 흐리지 않음
SCALES = {'snow': 0.5, 'rain': 0.5, 'xmas': 1.0, 'newyear': 1.0}
ONLY = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--only=')), 'snow,rain,xmas,newyear').split(',')
SAMPLES = int(next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--samples=')), '40'))

# 배경 장면을 그대로 만든다 (같은 난수 → 같은 나무·덤불 자리). 먼 안개는 장식 재료까지 만든 뒤 한 번에
os.environ['NOHAZE'] = '1'
sys.argv = [os.path.join(HERE, 'parade_bg.py'), OUT, '4', '--scene-only', f'--time={TIME_ARG}']
G = {'__name__': 'parade_bg', '__file__': sys.argv[0]}
exec(compile(open(sys.argv[0], encoding='utf-8').read(), sys.argv[0], 'exec'), G)
scene, coll, mat, glow, lin, TP, TIME, NIGHT = (G[k] for k in ('scene', 'coll', 'mat', 'glow', 'lin', 'TP', 'TIME', 'NIGHT'))
FRONT, BG_W, BG_H = G['FRONT'], G['BG_W'], G['BG_H']
ORIG = [o for o in scene.objects if o.type in ('MESH', 'FONT')]
rnd = random.Random(11)

def new_obj(name, bm, mats, smooth=False):
    me = bpy.data.meshes.new(name)
    if smooth:
        for f in bm.faces: f.smooth = True
    bm.normal_update(); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    o = bpy.data.objects.new(name, me); coll.objects.link(o)
    return o

def ngon(bm, c, r, n=10, jit=0.25, sx=1.0, sy=1.0, mi=0, seed=0):
    vs = []
    for k in range(n):
        a = 2 * math.pi * k / n
        rr = r * (1 + jit * noise.noise(Vector((math.cos(a) * 1.3 + seed, math.sin(a) * 1.3, seed * 0.7))))
        vs.append(bm.verts.new((c[0] + math.cos(a) * rr * sx, c[1] + math.sin(a) * rr * sy, c[2])))
    f = bm.faces.new(vs); f.material_index = mi
    return f

def ico(bm, c, r, mi=0, sub=1, sq=(1, 1, 1), jit=0.0):
    res = bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in res['verts']:
        d = 1 + rnd.uniform(-jit, jit)
        v.co = Vector((c[0] + v.co.x * sq[0] * d, c[1] + v.co.y * sq[1] * d, c[2] + v.co.z * sq[2] * d))
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi
    return res['verts']

def cone(bm, c, r1, r2, h, seg=8, mi=0, rot=0.0):
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=h)
    ca, sa = math.cos(rot), math.sin(rot)
    for v in res['verts']:
        x, y = v.co.x * ca - v.co.y * sa, v.co.x * sa + v.co.y * ca
        v.co = Vector((c[0] + x, c[1] + y, c[2] + h / 2 + v.co.z))
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi
    return res['verts']

def box(bm, c, s, mi=0, rot=0.0):
    return G['box'](bm, c, s, mi, rot)

# ======================= 눈 =======================
SNOW = mat('snow', '#f3f7fb', 0.55)
SNOW_SKIP = {'asphalt', 'line', 'yellow', 'apt_win', 'apt_lit', 'lamp_on', 'lamp'}  # 차도(차가 다니는 곳)·창·불빛엔 안 쌓임

def snow_caps(src, thick, min_nz=0.45):
    """src의 위를 향한 면을 복사해 위로 thick만큼 두껍게 (가장자리는 얇게). 세계 좌표 bmesh로 돌려줌"""
    deps = bpy.context.evaluated_depsgraph_get()
    ev = src.evaluated_get(deps)
    me = ev.to_mesh()
    bm = bmesh.new(); bm.from_mesh(me); ev.to_mesh_clear()
    bm.transform(src.matrix_world)
    bm.normal_update()
    names = [s.material.name if s.material else '' for s in src.material_slots]
    def skip(f):
        if f.normal.z < min_nz or (f.material_index < len(names) and names[f.material_index] in SNOW_SKIP): return True
        if src.name == 'grass':  # 땅 눈이 차도·인도·광장(땅보다 조금 높음)을 덮지 않게
            c = f.calc_center_median()
            return abs(c.y) < 12.6 or (abs(c.x) < 47 and 13 < c.y < 43)
        return False
    kill = [f for f in bm.faces if skip(f)]
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    if not bm.faces: bm.free(); return None
    # 가장자리(이웃 면이 없는 꼭짓점)는 거의 안 올리고, 안쪽은 소복하게 (울퉁불퉁)
    edge = {v for e in bm.edges if e.is_boundary for v in e.verts}
    for v in bm.verts:
        n = noise.noise(v.co * 0.35)
        k = 0.25 if v in edge else 1.0
        v.co.z += 0.02 + thick * k * (0.8 + 0.45 * n)
    # 옆벽: 가장자리 고리를 원래 높이까지 내린 띠
    bnd = [e for e in bm.edges if e.is_boundary]
    res = bmesh.ops.extrude_edge_only(bm, edges=bnd)
    for v in (g for g in res['geom'] if isinstance(g, bmesh.types.BMVert)):
        v.co.z -= thick * 0.6 + 0.04
    for f in bm.faces: f.material_index = 0
    return bm

def build_snow():
    made = {'bg': [], 'fg': []}
    THICK = {'grass': 0.5, 'road': 0.22, 'trees': 0.45, 'trees_front': 0.5, 'front_props': 0.3, 'flowers': 0.3, 'apartments': 0.5,
             'lamps': 0.18, 'mountains': 1.2, 'mountain_pines': 0.5}
    for o in ORIG:
        if o.type != 'MESH': continue
        t = THICK.get(o.name, THICK.get(next((k for k in THICK if o.name.startswith(k)), ''), 0.35))
        if 'mountain' in o.name or 'ridge' in o.name: t = 1.2
        bm = snow_caps(o, 0.25, 0.75) if o.name.startswith('raim') else snow_caps(o, t)  # 과학관 공은 꼭대기만 얇게 (판 무늬가 보이게)
        if not bm: continue
        so = new_obj(f'snow_{o.name}', bm, [SNOW], smooth=True)
        made['fg' if o.name in FRONT else 'bg'].append(so)
    # 연석 옆 눈 더미 (치운 눈이 쌓인 것처럼): 차도 가장자리, 차 바퀴 자리(y=±4 근처)는 비움
    bm = bmesh.new()
    for side in (-1, 1):
        x = -200.0
        while x < 200:
            ico(bm, (x, side * 7.75, 0.05), rnd.uniform(0.7, 1.3), 0, 2, sq=(rnd.uniform(1.6, 2.6), 0.75, 0.55), jit=0.12)
            x += rnd.uniform(1.8, 3.2)
    # 차도 가운데 살짝 뿌린 눈 (바퀴 자국 사이)
    for _ in range(260):
        x, y = rnd.uniform(-200, 200), rnd.choice((-1, 1)) * rnd.uniform(0.3, 1.6) + rnd.choice((-4, 0, 4)) * (1 if rnd.random() < 0.3 else 0)
        f = ngon(bm, (x, y, 0.045), rnd.uniform(0.3, 0.9), 7, 0.35, sx=rnd.uniform(1.5, 3), seed=rnd.random() * 50)
    made['bg'].append(new_obj('snow_drifts', bm, [SNOW], smooth=True))
    return made

# ======================= 비 =======================
def wet_mat(name, hexcol, rough, cover):
    """물기: 투명(아래 그림이 보임)과 어두운 광택을 섞음 → 그림이 어두워지고 하늘·불빛이 비침"""
    m = bpy.data.materials.new(name)
    try: m.use_nodes = True
    except Exception: pass
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*lin(hexcol), 1)
    b.inputs['Roughness'].default_value = rough
    try: b.inputs['Specular IOR Level'].default_value = 0.9
    except Exception: pass
    out = N.get('Material Output')
    tr = N.new('ShaderNodeBsdfTransparent'); mx = N.new('ShaderNodeMixShader')
    # 물기가 고르지 않게: 잡음으로 덮는 정도를 바꿈
    tc = N.new('ShaderNodeTexCoord'); nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 0.08
    L.new(tc.outputs['Object'], nz.inputs['Vector'])
    mr = N.new('ShaderNodeMapRange'); mr.inputs['From Min'].default_value = 0.35; mr.inputs['From Max'].default_value = 0.65
    mr.inputs['To Min'].default_value = cover * 0.75; mr.inputs['To Max'].default_value = min(1, cover * 1.15)
    L.new(nz.outputs['Fac'], mr.inputs['Value'])
    L.new(mr.outputs['Result'], mx.inputs['Fac']); L.new(tr.outputs[0], mx.inputs[1]); L.new(b.outputs[0], mx.inputs[2])
    L.new(mx.outputs[0], out.inputs['Surface'])
    return m

def build_rain():
    made = {'bg': [], 'fg': []}
    WET_ROAD = wet_mat('wet_road', '#262b33', 0.16, 0.62)
    WET_PAVE = wet_mat('wet_pave', '#5b5f66', 0.22, 0.45)
    PUDDLE = mat('puddle', '#a9bccb', 0.04)  # 거울처럼 하늘을 비추는 물 (살짝 푸른 회색)
    PUDDLE.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = 1.0
    bm = bmesh.new()
    box(bm, (0, 0, 0.032), (1400, 15.6, 0.004), 0)          # 차도 (차선은 이보다 높아 그대로 보임)
    for y in (-10.2, 10.2): box(bm, (0, y, 0.503), (1400, 3.4, 0.004), 1)   # 인도
    box(bm, (0, 28, 0.183), (92, 28, 0.004), 1)             # 광장
    made['bg'].append(new_obj('rain_wet', bm, [WET_ROAD, WET_PAVE]))
    bm = bmesh.new()
    for k in range(90):  # 차도 웅덩이 (주로 가장자리)
        y = rnd.choice((-1, 1)) * rnd.choice((rnd.uniform(5.8, 7.6), rnd.uniform(0.5, 2.6)))
        ngon(bm, (rnd.uniform(-180, 180), y, 0.06), rnd.uniform(0.5, 1.4), 12, 0.35, sx=rnd.uniform(1.6, 3.2), seed=k * 3.1)
    for k in range(50):  # 인도·광장 웅덩이
        if k < 34: c = (rnd.uniform(-180, 180), rnd.choice((-10.2, 10.2)) + rnd.uniform(-0.9, 0.9), 0.53)
        else: c = (rnd.uniform(-42, 42), rnd.uniform(16, 30), 0.21)
        ngon(bm, c, rnd.uniform(0.4, 1.1), 12, 0.35, sx=rnd.uniform(1.3, 2.4), seed=100 + k * 2.3)
    made['bg'].append(new_obj('rain_puddles', bm, [PUDDLE]))
    return made

# ======================= 크리스마스 =======================
BULBS = []  # 페이지에서 반짝일 전구 자리 [x, y, z, 색]
BULB_COLS = ['#ff5a5a', '#ffd25a', '#5ad1ff', '#7dff8a', '#ff8ad8']
def build_xmas():
    made = {'bg': [], 'fg': []}
    rnd.seed(11)  # 눈·비를 같이 만들든 안 만들든 장식 자리가 같게 (decor.json과 네 때 그림이 맞게)
    k_glow = 2.5 if NIGHT else (1.6 if TIME == 'sunset' else 0.9)
    PINE, PINE2, TRUNK = mat('x_pine', '#2f7d4a', 0.7), mat('x_pine2', '#3f9659', 0.7), mat('x_trunk', '#6b4a33')
    RED, GOLD, BLUEB = mat('x_red', '#d9283a', 0.25), mat('x_gold', '#f2b632', 0.25), mat('x_blue', '#2f74d6', 0.25)
    STAR = glow('x_star', '#ffd75a', 3 * k_glow, '#ffd75a')
    BOXES = [mat('x_box1', '#e0394a', 0.5), mat('x_box2', '#2b8a5a', 0.5), mat('x_box3', '#f4f1e8', 0.5), mat('x_box4', '#3b6fd1', 0.5)]
    RIB = mat('x_ribbon', '#f2c230', 0.4)
    BULBM = [glow(f'x_bulb{i}', c, 4 * k_glow, c) for i, c in enumerate(BULB_COLS)]
    mats = [PINE, PINE2, TRUNK, RED, GOLD, BLUEB, STAR, RIB] + BOXES + BULBM
    MI = {m.name: i for i, m in enumerate(mats)}
    bm = bmesh.new()

    def tree(x, y, H):
        R = H * 0.36
        cone(bm, (x, y, 0.18), R * 0.12, R * 0.1, H * 0.14, 8, MI['x_trunk'])
        tiers = 4
        for t in range(tiers):
            z0 = 0.18 + H * (0.1 + 0.2 * t)
            r = R * (1 - 0.2 * t)
            cone(bm, (x, y, z0), r, 0, H * 0.36, 9, MI['x_pine' if t % 2 == 0 else 'x_pine2'], rot=t * 0.35)
            # 장식 공: 층 아래 가장자리 둘레
            n = 9 - t
            for i in range(n):
                a = 2 * math.pi * (i + 0.5 * t) / n + rnd.uniform(-0.15, 0.15)
                rr = r * 0.86
                col = ['x_red', 'x_gold', 'x_blue'][(i + t) % 3]
                ico(bm, (x + math.cos(a) * rr, y + math.sin(a) * rr, z0 + H * 0.05), H * 0.028, MI[col], 2)
        # 전구 줄: 아래에서 위로 도는 나선 (원뿔 겉면)
        top = 0.18 + H * 0.96
        turns, nb = 4.5, 64
        for i in range(nb):
            u = i / nb
            z = 0.18 + H * 0.14 + (top - 0.18 - H * 0.14) * u * 0.9
            rr = R * (1 - u) * 0.98 + 0.1
            a = 2 * math.pi * turns * u
            p = (x + math.cos(a) * rr, y + math.sin(a) * rr, z)
            ci = i % len(BULB_COLS)
            ico(bm, p, H * 0.016, MI[f'x_bulb{ci}'], 1)
            if math.sin(a) < 0.2: BULBS.append([round(p[0], 2), round(p[1], 2), round(p[2], 2), ci])  # 앞쪽(카메라 쪽)만
        # 별
        sz = H * 0.07
        sy = y - H * 0.06  # 트리 꼭대기 원뿔보다 앞(카메라 쪽): 가운데 두면 잎이 별을 뚫고 나와 가림
        vs = []
        for i in range(10):
            a = math.pi / 2 + 2 * math.pi * i / 10
            r = sz if i % 2 == 0 else sz * 0.45
            vs.append((x + math.cos(a) * r, sy - 0.25, top + sz * 0.6 + math.sin(a) * r))
        f = bm.faces.new([bm.verts.new(v) for v in vs]); f.material_index = MI['x_star']
        ext = bmesh.ops.extrude_face_region(bm, geom=[f])
        for v in (g for g in ext['geom'] if isinstance(g, bmesh.types.BMVert)): v.co.y += 0.5
        BULBS.append([x, round(sy - 0.6, 2), round(top + sz * 0.6, 2), -1])
        # 선물 상자
        for i in range(6):
            a = rnd.uniform(-2.6, -0.5)  # 앞쪽
            rr = R * rnd.uniform(0.55, 0.95)
            s = H * rnd.uniform(0.06, 0.1)
            cx, cy = x + math.cos(a) * rr, y + math.sin(a) * rr
            rot = rnd.uniform(0, 1.5)
            box(bm, (cx, cy, 0.18 + s / 2), (s, s, s), MI[f'x_box{1 + i % 4}'], rot)
            box(bm, (cx, cy, 0.18 + s / 2), (s * 1.02, s * 0.2, s * 1.02), MI['x_ribbon'], rot)
            box(bm, (cx, cy, 0.18 + s / 2), (s * 0.2, s * 1.02, s * 1.02), MI['x_ribbon'], rot)

    tree(-25, 21, 18)
    tree(25, 21, 15)
    # 가로등 화환 (인도 쪽 얼굴) + 가로등 사이 전구 줄
    for x in range(-140, 141, 28):
        res = bmesh.ops.create_circle(bm, cap_ends=False, segments=12, radius=0.85)
        ring = res['verts']
        for v in ring: v.co = Vector((x + v.co.x, 10.95, 4.6 + v.co.y))
        for i, v in enumerate(ring):
            ico(bm, tuple(v.co), 0.42, MI['x_pine' if i % 2 else 'x_pine2'], 1, jit=0.15)
            if i % 3 == 0: ico(bm, (v.co.x, 10.55, v.co.z), 0.14, MI['x_red'], 1)
        box(bm, (x, 10.5, 3.75), (0.7, 0.2, 0.45), MI['x_red'])  # 리본
    for x0 in range(-140, 140, 28):
        nb = 13
        for i in range(1, nb):
            u = i / nb
            x = x0 + 28 * u
            z = 6.4 - 1.6 * 4 * u * (1 - u)
            p = (x, 10.6, z)
            ci = i % len(BULB_COLS)
            ico(bm, p, 0.17, MI[f'x_bulb{ci}'], 1)
            BULBS.append([round(x, 2), 10.6, round(z, 2), ci])
    made['bg'].append(new_obj('xmas', bm, mats))
    return made

# ======================= 새해 (2027 정미년) =======================
# 과학관 오른쪽 옆(광장)에 큰 복주머니(위는 빨강·福 글씨·금색 매듭끈, 아래는 색동 줄) + 둘레에 금화 더미.
# 걷는 양은 페이지가 그린다 (sheep.py → sheep.glb)
def cjk_font():
    """福 글씨용 한자 글꼴: CJK_FONT 환경 변수 → 흔한 자리 → fc-match. 없으면 None (그때는 한글 '복'을 Pretendard로)"""
    cands = [os.environ.get('CJK_FONT', ''), '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
             '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', '/System/Library/Fonts/PingFang.ttc', 'C:/Windows/Fonts/malgunbd.ttf']
    try:
        import subprocess
        cands.append(subprocess.run(['fc-match', '-f', '%{file}', ':lang=zh:weight=bold'], capture_output=True, text=True).stdout.strip())
    except Exception: pass
    return next((c for c in cands if c and os.path.exists(c)), None)

def build_newyear():
    made = {'bg': [], 'fg': []}
    rnd.seed(27)
    # 색은 규원 님이 준 복주머니 사진에서 뽑아 맞춤. 채도가 죽지 않게 제 색으로 아주 조금 스스로 빛나게 (vivid)
    def vivid(name, hexcol, rough=0.45, k=0.22):
        m = mat(name, hexcol, rough); b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Emission Color'].default_value = (*lin(hexcol), 1)
        b.inputs['Emission Strength'].default_value = k * (0.35 if NIGHT else 1)
        return m
    RED, RED2 = vivid('n_red', '#fb0420'), vivid('n_red2', '#d00018', k=0.05)
    GOLD = vivid('n_gold', '#ffd84a', 0.35)
    WHITE = mat('n_white', '#fbfaf5', 0.5)
    # 앞 가운데(노랑)부터 오른쪽으로: 노랑·초록·파랑·…·보라·주황 (한 줄 40°)
    SAEK = [vivid(f'n_saek{i}', c, 0.5) for i, c in enumerate(['#ffe01f', '#6fd021', '#1595c4', '#f0609e', '#fb4a1c', '#ffe01f', '#6fd021', '#a8359f', '#fb4a1c'])]
    PINK, PEARL = mat('n_pink', '#ffb9c0', 0.4), mat('n_pearl', '#e3f2fa', 0.3)
    COIN, COIN2 = vivid('n_coin', '#ffe768', 0.3, 0.3), vivid('n_coin2', '#ffcb33', 0.35, 0.3)   # 밝은 금색 (윗면·옆면)
    mats = [RED, RED2, GOLD, WHITE, PINK, PEARL, COIN, COIN2] + SAEK
    MI = {m.name: i for i, m in enumerate(mats)}
    bm = bmesh.new()
    CX, CY, Z0, S = 19.0, 19.5, 0.18, 1.4      # 자리(과학관 오른쪽 앞 광장, 가로등 x=0·28 사이)·크기
    # 옆모습 (높이, 반지름): 둥근 아래 → 잘록한 목 → 꽃잎처럼 벌어진 주둥이
    # 사진처럼 가로와 세로가 비슷하게 (가로가 넓으면 넙적해 보임)
    PROF = [(0.0, 2.35), (0.1, 2.75), (0.35, 3.2), (0.8, 3.5), (1.5, 3.68), (2.2, 3.72), (2.8, 3.66), (3.15, 3.57), (3.7, 3.33), (4.3, 2.95),
            (4.9, 2.42), (5.4, 1.85), (5.8, 1.32), (6.08, 1.0), (6.3, 0.94), (6.55, 1.08), (7.0, 1.42), (7.5, 1.78), (7.72, 1.9)]
    BAND = (2.8, 3.15)        # 흰 띠 (이보다 아래는 색동, 위는 빨강)
    NSEG = 72
    def r_at(z):
        for (z0, r0), (z1, r1) in zip(PROF, PROF[1:]):
            if z0 <= z <= z1: return r0 + (r1 - r0) * (z - z0) / max(1e-6, z1 - z0)
        return 0.0
    rings = []
    for j, (z, r) in enumerate(PROF):
        ring = []
        for k in range(NSEG):
            a = 2 * math.pi * k / NSEG
            rr, zz = r, z
            if j >= len(PROF) - 2:                            # 주둥이 끝: 물결 모양으로 위아래 출렁
                w = math.cos(a * 6); zz += 0.2 * w; rr *= 1 + 0.06 * w
            ring.append(bm.verts.new((CX + math.cos(a) * rr * S, CY + math.sin(a) * rr * S, Z0 + zz * S)))
        rings.append(ring)
    for j in range(len(rings) - 1):
        for k in range(NSEG):
            k2 = (k + 1) % NSEG
            vs = [rings[j][k], rings[j][k2], rings[j + 1][k2], rings[j + 1][k]]
            if len(set(vs)) < 4: continue
            f = bm.faces.new(vs); f.smooth = True
            zc = (PROF[j][0] + PROF[j + 1][0]) / 2
            a = 2 * math.pi * (k + 0.5) / NSEG
            if zc < BAND[0]: f.material_index = MI[f'n_saek{int((math.degrees(a) - 270 + 20) % 360 // 40)}']
            elif zc < BAND[1]: f.material_index = MI['n_white']
            elif j == len(PROF) - 2: f.material_index = MI['n_gold']   # 주둥이 테두리 금색
            else: f.material_index = MI['n_red']
    bm.faces.new(rings[0][::-1]).material_index = MI['n_saek0']  # 바닥
    # 주둥이 안쪽 (어두운 빨강 뚜껑)
    inner = [bm.verts.new((CX + math.cos(2 * math.pi * k / NSEG) * 1.55 * S, CY + math.sin(2 * math.pi * k / NSEG) * 1.55 * S, Z0 + 7.2 * S)) for k in range(NSEG)]
    bm.faces.new(inner).material_index = MI['n_red2']
    # 흰 띠는 살짝 도톰하게
    res = bmesh.ops.create_cone(bm, cap_ends=False, segments=NSEG, radius1=r_at(BAND[0]) * S * 1.012, radius2=r_at(BAND[1]) * S * 1.012, depth=(BAND[1] - BAND[0]) * S)
    for v in res['verts']: v.co = Vector((CX + v.co.x, CY + v.co.y, Z0 + (BAND[0] + BAND[1]) / 2 * S + v.co.z))
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = MI['n_white']; f.smooth = True

    def tube(pts, r, mi, seg=8):
        for a, b in zip(pts, pts[1:]):
            a, b = Vector(a), Vector(b); d = b - a
            c = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=d.length)
            q = d.to_track_quat('Z', 'Y')
            for v in c['verts']: v.co = a + q @ (v.co + Vector((0, 0, d.length / 2)))
            for f in {f for v in c['verts'] for f in v.link_faces}: f.material_index = mi; f.smooth = True
            ico(bm, tuple(b), r * 1.0, mi, 1)
    # 금색 매듭끈: 목을 두 번 감고, 앞에 나비매듭 + 늘어진 끈 끝에 분홍·흰 구슬
    zn = Z0 + 6.3 * S
    for dz in (-0.12, 0.14):
        rr = 0.98 * S + 0.12
        tube([(CX + math.cos(a) * rr, CY + math.sin(a) * rr, zn + dz * S) for a in (2 * math.pi * i / 24 for i in range(25))], 0.13, MI['n_gold'])
    fx, fy, fz = CX, CY - 1.0 * S - 0.2, zn
    ico(bm, (fx, fy, fz), 0.32, MI['n_gold'], 2, sq=(1.1, 0.8, 1.0))
    for sd in (-1, 1):
        loop = [(fx + sd * (0.2 + 1.2 * math.sin(t * math.pi) ** 0.8 * (1 - 0.15 * t)) * S * 0.95, fy - 0.1, fz + 0.75 * S * math.sin(t * 2 * math.pi) * 0.75 + 0.05) for t in (i / 14 for i in range(15))]
        tube(loop, 0.11, MI['n_gold'])
        hang = [(fx, fy, fz)]
        for i in range(1, 9):
            t = i / 8
            z = fz - 1.6 * S * t
            rr = r_at((z - Z0) / S) * S
            x = fx + sd * 1.75 * S * t ** 0.75
            y = CY - math.sqrt(max(0.05, rr * rr - (x - CX) ** 2)) - 0.22
            hang.append((x, y, z))
        tube(hang, 0.1, MI['n_gold'])
        ex, ey, ez = hang[-1]
        ico(bm, (ex, ey - 0.1, ez - 0.05), 0.3, MI['n_pink'], 2)
        ico(bm, (ex, ey - 0.12, ez - 0.55), 0.24, MI['n_pearl'], 2)
    made['bg'].append(new_obj('newyear_bag', bm, mats))

    # 福 글씨: 글자 면을 주머니 겉면에 붙임 (앞쪽으로 꼭짓점을 겉면까지 밀어서 휘게)
    font = cjk_font()
    td = bpy.data.curves.new('n_fuk', 'FONT')
    try: td.font = bpy.data.fonts.load(font or G['FONT_BOLD'])
    except Exception: pass
    td.body = '福' if font else '복'; td.size = 2.3 * S; td.extrude = 0.08; td.offset = 0.04; td.align_x = 'CENTER'; td.align_y = 'CENTER'
    to = bpy.data.objects.new('n_fuk', td); coll.objects.link(to)
    to.rotation_euler = (math.radians(90), 0, 0); to.location = (CX, CY - 5, Z0 + 4.25 * S)
    deps = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(to.evaluated_get(deps))
    me.transform(to.matrix_world); bpy.data.objects.remove(to)
    bmt = bmesh.new(); bmt.from_mesh(me)
    for v in bmt.verts:
        z = v.co.z; rr = r_at((z - Z0) / S) * S
        front = v.co.y < CY - 5 - 0.01  # 앞면(카메라 쪽) 꼭짓점
        v.co.y = CY - math.sqrt(max(0.05, rr * rr - (v.co.x - CX) ** 2)) - (0.12 if front else 0.0)
    for f in bmt.faces: f.material_index = 0
    made['bg'].append(new_obj('newyear_fuk', bmt, [GOLD]))

    # 금화: 쌓인 더미 둘 + 흩어진 것 (앞쪽에 몰아서 보이게)
    bm = bmesh.new()
    def coin(x, y, z, tilt=0.0, rot=0.0, r=0.85):
        c = bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=r, radius2=r, depth=0.22)
        for v in c['verts']:
            p = Vector((v.co.x, v.co.y, v.co.z))
            p.rotate(Euler((tilt, 0, rot)))
            v.co = Vector((x, y, z + 0.11)) + p
        fs = {f for v in c['verts'] for f in v.link_faces}
        for f in fs: f.material_index = 0 if abs(f.normal.z) > 0.5 else 1; f.smooth = abs(f.normal.z) < 0.5
    from mathutils import Euler
    for (sx, sy, n) in ((CX + 6.0, CY - 2.8, 8), (CX - 5.8, CY - 3.2, 4), (CX + 7.0, CY - 0.6, 4)):
        for i in range(n): coin(sx + rnd.uniform(-0.1, 0.1), sy + rnd.uniform(-0.1, 0.1), Z0 + i * 0.23, 0, rnd.uniform(0, 3))
    for i in range(14):
        a = rnd.uniform(-2.9, -0.25); rr = rnd.uniform(5.2, 7.6)
        coin(CX + math.cos(a) * rr, CY + math.sin(a) * rr * 0.75, Z0, rnd.uniform(0, 0.12), rnd.uniform(0, 3))
    made['bg'].append(new_obj('newyear_coins', bm, [COIN, COIN2]))
    return made

# ======================= 렌더 =======================
builders = {'snow': build_snow, 'rain': build_rain, 'xmas': build_xmas, 'newyear': build_newyear}
DECOR = {k: builders[k]() for k in ONLY}
if not os.environ.get('NOHAZE_DECOR'): G['add_haze']()
DEC_OBJS = [o for d in DECOR.values() for l in d.values() for o in l]
for o in ORIG: o.is_holdout = True

def render_layer(name, show, scale):
    for o in DEC_OBJS: o.hide_render = o not in show
    path = os.path.join(OUT, f'{name}.png')
    G['render'](path, int(BG_W * scale), int(BG_H * scale), SAMPLES)
    import numpy as np
    from PIL import Image
    a = np.array(Image.open(path).convert('RGBA'))
    os.remove(path)
    if a[:, :, 3].max() < 8: print('empty', name); return False
    a[a[:, :, 3] < 6] = 0
    Image.fromarray(a).save(os.path.join(OUT, f'{name}.webp'), quality=82, method=6)
    print('wrote', name)
    return True

for d, layers in DECOR.items():
    for layer, objs in layers.items():
        if objs: render_layer(f'decor-{d}-{layer}-{TIME}', set(objs), float(SCALE_ARG) if SCALE_ARG else SCALES[d])
if 'xmas' in DECOR:
    with open(os.path.join(OUT, 'decor.json'), 'w') as fp:
        json.dump({'bulbs': BULBS, 'cols': BULB_COLS}, fp)
print('done', OUT)
