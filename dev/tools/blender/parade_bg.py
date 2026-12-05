# 퍼레이드(show.html) 배경 장면: RAIM(서울로봇인공지능과학관) 건물 + 바위산 + 나무·아파트·소품 (로우폴리)
# Blender를 파이썬 모듈(bpy)로 화면 없이 실행:  python3 tools/blender/parade_bg.py <출력 폴더> [단계 1~4] [--final] [--time=morning|day|sunset|night]
#   단계마다 지금까지 만든 장면을 퍼레이드 카메라 시점으로 렌더(step-N.png), 끝에 parade_bg.blend 저장
# 좌표: three.js 퍼레이드와 같음 (z 위, x 화면 오른쪽, y 화면 안쪽, 차 길이 10). 차도는 y=-8.5~8.5, 인도는 ±8.5~11.9
import bpy, bmesh, math, random, sys, os
from mathutils import Vector, noise

args = [a for a in sys.argv[1:] if not a.startswith('--')]
OUT = args[0] if args else 'out'
FONT_BOLD = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../node_modules/pretendard/dist/public/static/alternative/Pretendard-ExtraBold.ttf')
STEP = int(args[1]) if len(args) > 1 else 4
FINAL = '--final' in sys.argv
TIME = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--time=')), 'day')
# 시간대: 해(방향·색·세기), 하늘빛(주변광), 노출, 불빛(창·가로등·건물 조명) 세기
TIMES = {
    'morning': dict(sun=(-60, 40, -30), sun_col=(1.0, 0.88, 0.74), sun_e=2.6, world='#b9d6ec', world_s=0.45, exp=-0.3, glow=0.6, lit=0.10),
    'day':     dict(sun=(38, 52, -52), sun_col=(1.0, 0.96, 0.9), sun_e=3.4, world='#9fd3f2', world_s=0.5, exp=-0.35, glow=0.6, lit=0.10),
    'sunset':  dict(sun=(70, 35, -14), sun_col=(1.0, 0.74, 0.52), sun_e=2.6, world='#c7a9a6', world_s=0.45, exp=-0.2, glow=2.5, lit=0.30),
    'night':   dict(sun=(-30, 40, -45), sun_col=(0.62, 0.72, 1.0), sun_e=0.28, world='#24345c', world_s=0.32, exp=0.25, glow=9.0, lit=0.55),
}
TP = TIMES[TIME]
NIGHT = TIME == 'night'
os.makedirs(OUT, exist_ok=True)
random.seed(4)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
coll = scene.collection

# ---------- 재료 ----------
def lin(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
MATS = {}
def mat(name, hexcol, rough=0.85, metal=0.0, spec=0.3):
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name)
    try: m.use_nodes = True
    except Exception: pass
    b = m.node_tree.nodes.get('Principled BSDF')
    col = (*lin(hexcol), 1)
    b.inputs['Base Color'].default_value = col
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if 'Specular IOR Level' in b.inputs: b.inputs['Specular IOR Level'].default_value = spec
    m.diffuse_color = col
    MATS[name] = m
    return m
def glow(name, hexcol, strength, base='#20242a'):  # 스스로 빛나는 재료 (켜진 창·가로등)
    m = mat(name, base, 0.5)
    b = m.node_tree.nodes.get('Principled BSDF')
    ec = b.inputs.get('Emission Color') or b.inputs.get('Emission')
    ec.default_value = (*lin(hexcol), 1)
    b.inputs['Emission Strength'].default_value = strength
    return m
def point(name, loc, energy, col=(1.0, 0.82, 0.55), r=0.5):
    ld = bpy.data.lights.new(name, 'POINT'); ld.energy = energy; ld.color = col; ld.shadow_soft_size = r
    o = bpy.data.objects.new(name, ld); o.location = loc; coll.objects.link(o)

def obj_from_bm(name, bm, mats, loc=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    o = bpy.data.objects.new(name, me)
    coll.objects.link(o)
    o.location = loc
    return o

def box(bm, c, s, mi=0, rot_z=0.0):
    """bm에 상자 추가 (가운데 c, 크기 s)"""
    r = bmesh.ops.create_cube(bm, size=1)
    vs = r['verts']
    cz, sz = math.cos(rot_z), math.sin(rot_z)
    for v in vs:
        x, y, z = v.co.x * s[0], v.co.y * s[1], v.co.z * s[2]
        v.co = Vector((c[0] + x * cz - y * sz, c[1] + x * sz + y * cz, c[2] + z))
    for f in {f for v in vs for f in v.link_faces}: f.material_index = mi
    return vs

def blob(bm, c, r, mi=0, sub=1, jit=0.18, sq=(1, 1, 1)):
    """찌그러진 작은 공 (나무 잎·덤불·바위)"""
    res = bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in res['verts']:
        d = 1 + random.uniform(-jit, jit)
        v.co = Vector((c[0] + v.co.x * d * sq[0], c[1] + v.co.y * d * sq[1], c[2] + v.co.z * d * sq[2]))
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi
    return res['verts']

def cone(bm, c, r1, r2, h, seg=6, mi=0):
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=h)
    for v in res['verts']: v.co = Vector((c[0] + v.co.x, c[1] + v.co.y, c[2] + h / 2 + v.co.z))
    for f in {f for v in res['verts'] for f in v.link_faces}: f.material_index = mi
    return res['verts']

# ---------- 카메라·빛 (퍼레이드와 같은 카메라) ----------
# 하늘(위 1/4)·산·건물·길(아래 1/3)이 층으로 보이게: 낮게, 조금 넓게
CAM_POS, CAM_AT, FOV_V = Vector((0, -100, 24)), Vector((0, 26, 8.3)), 30
def camera_and_light():
    cd = bpy.data.cameras.new('cam')
    cd.sensor_fit = 'VERTICAL'; cd.sensor_height = 24
    cd.lens = 12 / math.tan(math.radians(FOV_V / 2))
    cd.clip_start, cd.clip_end = 1, 3000
    cam = bpy.data.objects.new('cam', cd); coll.objects.link(cam)
    cam.location = CAM_POS
    cam.rotation_euler = (CAM_AT - CAM_POS).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.exposure = TP['exp']
    sd = bpy.data.lights.new('sun', 'SUN')
    sd.energy = TP['sun_e']; sd.angle = math.radians(7); sd.color = TP['sun_col']
    sun = bpy.data.objects.new('sun', sd); coll.objects.link(sun)
    sun.rotation_euler = Vector(TP['sun']).to_track_quat('-Z', 'Y').to_euler()  # 낮: 왼쪽 앞 위에서
    w = bpy.data.worlds.new('world'); scene.world = w
    try: w.use_nodes = True
    except Exception: pass
    bg = w.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (*lin(TP['world']), 1)
    bg.inputs['Strength'].default_value = TP['world_s']

# ---------- 1. 땅·길 ----------
def ground_and_road():
    bm = bmesh.new()
    # 잔디: 차도 뒤쪽은 넓게, 살짝 울퉁불퉁 (멀수록 크게)
    nx, ny = 64, 40
    xs = [-700 + 1400 * i / nx for i in range(nx + 1)]
    ys = [-140 + (520 * (j / ny) ** 1.5) for j in range(ny + 1)]
    grid = [[bm.verts.new((x, y, 0)) for x in xs] for y in ys]
    for j in range(ny):
        for i in range(nx):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    for row in grid:
        for v in row:
            y = v.co.y
            if abs(y) > 14: v.co.z = max(0, noise.noise(Vector((v.co.x * 0.02, y * 0.02, 0))) * min(1, (abs(y) - 14) / 40) * 2.2) - 0.05
            else: v.co.z = -0.05
    for f in bm.faces:
        cy = f.calc_center_median().y
        f.material_index = 0 if (int(f.calc_center_median().x / 30) + int(cy / 30)) % 3 else 1
    obj_from_bm('grass', bm, [mat('grass', '#7fba52'), mat('grass2', '#76b04c')])
    bm = bmesh.new()
    box(bm, (0, 0, -0.02), (1400, 17, 0.1), 0)  # 차도
    for y in (-7.9, 7.9): box(bm, (0, y, 0.04), (1400, 0.35, 0.02), 1)
    for x in range(-700, 700, 7): box(bm, (x, 0, 0.04), (3.6, 0.35, 0.02), 2)
    for y in (-10.2, 10.2): box(bm, (0, y, 0.25), (1400, 3.4, 0.5), 3)  # 인도
    for y in (-8.55, 8.55): box(bm, (0, y, 0.3), (1400, 0.25, 0.6), 4)  # 연석
    # 과학관 앞 광장 (인도 뒤)
    for i in range(-11, 11):
        for j in range(0, 7):
            box(bm, (i * 4 + 2, 14 + j * 4 + 2, 0.08), (3.85, 3.85, 0.2), 3 if (i + j) % 2 else 5)
    obj_from_bm('road', bm, [mat('asphalt', '#4d535c', 0.9), mat('line', '#f4f4f0'), mat('yellow', '#f0c23a'), mat('pave', '#e6e0d4'), mat('curb', '#cfc8bb'), mat('pave2', '#d8d0c2')])

# ---------- 2. RAIM 건물 ----------
# 사진(정면): 아래가 잘린 둥근 공(옆으로 조금 넓음), 좌우 대칭. 흰 큰 판(모서리 둥근 사각형)이 줄마다 반 칸씩 엇갈려 붙고
# 판 사이는 짙은 이음선, 판 안은 가는 격자(작은 타일). 좌우에 그릴(구멍 판) 하나씩. 아래 어두운 유리 띠,
# 앞은 바닥까지 내려오는 흰 접힌 판(주름진 치마 모양)이 감싸고 가운데가 사다리꼴로 열린 입구
B_C = Vector((0, 64, 0))
B_RX, B_RZ, B_ZC, B_CUT = 32.0, 25.0, 13.0, 6.0   # 가로 반지름, 세로 반지름, 중심 높이, 잘린 높이
LAT_CUT = math.asin((B_CUT - B_ZC) / B_RZ)
R_CUT = B_RX * math.cos(LAT_CUT)                  # 잘린 곳 반지름
ROWS = [(-22, 4, 13), (4, 30, 12), (30, 54, 10), (54, 74, 7), (74, 90, 1)]  # (위도 아래, 위, 한 바퀴 판 수), 마지막은 꼭대기 뚜껑
SEAM, CORNER, TILE = 0.3, 1.1, 1.5              # 이음선 굵기·판 모서리 반지름·작은 타일 크기 (장면 단위)
GRILLE = [(1, 45.0), (1, -45.0)]                  # (줄, 경도°) 사진처럼 좌우 대칭 그릴 판

def raim_texture(W=4096, H=2048):
    """경도·위도 펼친 그림: 색(이음선·격자·그릴)과 높이(판 가운데가 살짝 부푼 베개 모양)"""
    import numpy as np
    lon = (np.arange(W) + 0.5) / W * 2 * math.pi - math.pi          # 0 = 정면(-y)
    lat = (np.arange(H) + 0.5) / H * math.pi - math.pi / 2
    LON, LAT = np.meshgrid(lon, lat)
    col = np.zeros((H, W, 3)); hgt = np.zeros((H, W))
    white, line, seam, grille = (np.array(lin(c)) for c in ('#f3f4f1', '#c9ced2', '#2f353b', '#a9b0b6'))
    for r, (a0, a1, n) in enumerate(ROWS):
        a0r, a1r = math.radians(a0), math.radians(a1)
        m = (LAT >= a0r) & (LAT < a1r)
        if not m.any(): continue
        lo, la = LON[m], LAT[m]
        cl = np.cos(la) * B_RX
        dy_top, dy_bot = (a1r - la) * B_RZ, (la - a0r) * B_RZ             # 위·아래 이음선까지 거리
        if n == 1:   # 꼭대기 뚜껑: 아래 이음선만
            d = -dy_bot
            hx = np.zeros_like(la); dx = lo * cl; dyc = dy_bot
        else:
            w = 2 * math.pi / n
            off = 0.5 if r % 2 == 0 else 0.0                              # 짝수 줄은 정면에 판 가운데, 홀수 줄은 이음선 → 좌우 대칭
            k = np.floor(lo / w + off)
            lc = (k - off + 0.5) * w                                       # 판 가운데 경도
            dx = (lo - lc) * cl; hx = w / 2 * cl
            hy = (a1r - a0r) / 2 * B_RZ; dyc = (la - (a0r + a1r) / 2) * B_RZ
            qx = np.abs(dx) - (hx - CORNER); qy = np.abs(dyc) - (hy - CORNER)
            d = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - CORNER
            dyc = dyc + hy
        # 판 안 가는 격자
        gx = np.abs(((dx + hx) / TILE + 0.5) % 1 - 0.5) * TILE
        gy = np.abs((dyc / TILE + 0.5) % 1 - 0.5) * TILE
        tline = (np.minimum(gx, gy) < 0.05) & (d < -0.5)
        c = np.where(tline[:, None], line, white)
        # 그릴 판: 판 안쪽 사각형에 가는 가로줄
        if n > 1:
            for gr, glon in GRILLE:
                if gr != r: continue
                inside = (np.abs(lo - math.radians(glon)) * cl < hx * 0.5) & (np.abs(dyc - hy) < hy * 0.42)
                stripe = ((dyc * 5) % 1) < 0.45
                c = np.where((inside & stripe)[:, None], grille, np.where(inside[:, None], line, c))
        s = d > -SEAM / 2
        c = np.where(s[:, None], seam, c)
        col[m] = c
        hgt[m] = np.where(s, 0.0, np.clip(-d / 3.0, 0, 1) ** 0.5 * (1 - 0.25 * tline))
    def img(name, arr):
        im = bpy.data.images.new(name, W, H, alpha=False, float_buffer=False)
        if arr.ndim == 2: arr = np.repeat(arr[:, :, None], 3, axis=2)
        px = np.concatenate([arr, np.ones((H, W, 1))], axis=2).astype(np.float32)
        if name.endswith('col'):  # 색은 sRGB로 저장 (lin으로 만든 값을 되돌림)
            px[:, :, :3] = np.where(px[:, :, :3] <= 0.0031308, px[:, :, :3] * 12.92, 1.055 * np.power(px[:, :, :3], 1 / 2.4) - 0.055)
        else: im.colorspace_settings.name = 'Non-Color'
        im.pixels.foreach_set(px.ravel()); im.pack()
        return im
    return img('raim_col', col), img('raim_hgt', hgt)

def raim():
    # 공 껍질: 경도·위도 격자 (UV = 펼친 그림 좌표)
    NU, NV = 160, 80
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    lats = [LAT_CUT + (math.pi / 2 - LAT_CUT) * j / NV for j in range(NV + 1)]
    rows = []
    for j, la in enumerate(lats):
        if j == NV: rows.append([bm.verts.new((0, 0, B_ZC + B_RZ))] * (NU + 1)); continue
        rows.append([bm.verts.new((math.sin(lo) * math.cos(la) * B_RX, -math.cos(lo) * math.cos(la) * B_RX, B_ZC + math.sin(la) * B_RZ))
                     for lo in (-math.pi + 2 * math.pi * i / NU for i in range(NU + 1))])
    for j in range(NV):
        for i in range(NU):
            vs = [rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]]
            uv = [(i / NU, (lats[j] + math.pi / 2) / math.pi), ((i + 1) / NU, (lats[j] + math.pi / 2) / math.pi),
                  ((i + 1) / NU, (lats[j + 1] + math.pi / 2) / math.pi), (i / NU, (lats[j + 1] + math.pi / 2) / math.pi)]
            if j == NV - 1: vs, uv = vs[:3], uv[:3]
            if len(set(vs)) < len(vs): continue
            f = bm.faces.new(vs); f.smooth = True
            for lp, t in zip(f.loops, uv): lp[uvl].uv = t
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.normal_update()
    for f in bm.faces:
        if f.normal.dot(f.calc_center_median() - Vector((0, 0, B_ZC))) < 0: f.normal_flip()
    shell = mat('raim_shell', '#f3f4f1', 0.5)
    tc, th = raim_texture()
    nt = shell.node_tree; N = nt.nodes; L = nt.links; b = N.get('Principled BSDF')
    t1 = N.new('ShaderNodeTexImage'); t1.image = tc; t1.interpolation = 'Cubic'
    t2 = N.new('ShaderNodeTexImage'); t2.image = th; t2.interpolation = 'Cubic'
    L.new(t1.outputs['Color'], b.inputs['Base Color'])
    bp = N.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.6; bp.inputs['Distance'].default_value = 0.25
    L.new(t2.outputs['Color'], bp.inputs['Height']); L.new(bp.outputs['Normal'], b.inputs['Normal'])
    obj_from_bm('raim_shell', bm, [shell], B_C)
    # 아래 어두운 유리 띠 (안으로 들어간 자리) + 잘린 바닥 면
    bm = bmesh.new()
    res = bmesh.ops.create_circle(bm, cap_ends=True, segments=64, radius=1)
    for v in res['verts']: v.co = Vector((v.co.x * R_CUT * 0.9, v.co.y * R_CUT * 0.9, 0))
    ext = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]: v.co.z = B_CUT + 0.5
    obj_from_bm('raim_base', bm, [mat('glass_dark', '#262e36', 0.15, 0.2, 0.6)], B_C)
    # 앞 흰 접힌 판(치마): 공 아래 둘레에서 바닥으로, 주름(앞뒤로 번갈아), 가운데 입구는 사다리꼴로 열림
    bm = bmesh.new()
    K, SPAN = 14, math.radians(100)
    WA, ZT = 10.0, B_CUT - 1.3; HA = ZT - 0.45          # 입구 반폭, 판 윗선 높이(공 아래 유리 띠가 보이게 낮춤), 입구 높이
    top, bot = [], []
    for i in range(K + 1):
        lo = -SPAN + 2 * SPAN * i / K
        dirv = Vector((math.sin(lo), -math.cos(lo), 0))
        front = max(0.0, math.cos(lo)) ** 1.5
        s = R_CUT * (1.0 + 0.2 * front) * (1.0 if i % 2 == 0 else 0.975)   # 주름
        pb = dirv * s
        zb = HA * max(0.0, min(1.0, (WA - abs(pb.x)) / (WA * 0.45))) ** 0.7           # 입구 (사다리꼴)
        top.append(bm.verts.new(dirv * (R_CUT * 0.93) + Vector((0, 0, ZT))))
        bot.append(bm.verts.new(pb + Vector((0, 0, zb))))
    for i in range(K):
        f1 = bm.faces.new((top[i], bot[i], bot[i + 1])); f2 = bm.faces.new((top[i], bot[i + 1], top[i + 1]))
    bm.normal_update()
    for f in bm.faces:
        if f.normal.dot(f.calc_center_median() - Vector((0, 0, 0))) < 0: f.normal_flip()
    obj_from_bm('raim_apron', bm, [mat('apron', '#f2f2ee', 0.55)], B_C)
    # 입구 안 유리문 (어둡게: 저녁에도 아래쪽은 불 켜지 않음)
    bm = bmesh.new()
    yE = -R_CUT * 0.93
    box(bm, (0, yE, HA / 2), (WA * 1.6, 0.3, HA), 0)
    for k in range(-3, 4): box(bm, (k * WA * 0.22, yE - 0.2, HA / 2), (0.12, 0.12, HA), 1)
    obj_from_bm('raim_door', bm, [mat('glass_dark', '#262e36'), mat('door_frame', '#8c949b', 0.5)], B_C)
    # RAIM 글자 (굵게: Pretendard ExtraBold) + 낮은 화단
    td = bpy.data.curves.new('raim_text', 'FONT')
    try: td.font = bpy.data.fonts.load(FONT_BOLD)
    except Exception: td.offset = 0.12
    td.body = 'RAIM'; td.size = 6.8; td.extrude = 0.7; td.bevel_depth = 0.05; td.align_x = 'CENTER'
    td.space_character = 1.05
    t = bpy.data.objects.new('raim_text', td); coll.objects.link(t)
    TX, TY = -40, 26
    t.location = (TX, TY, 1.3); t.rotation_euler = (math.radians(90), 0, 0)
    td.materials.append(mat('sign_white', '#fbfbfa', 0.4))
    bm = bmesh.new()
    box(bm, (TX, TY + 0.5, 0.6), (26, 3, 1.2), 0)
    for i in range(8): blob(bm, (TX - 11 + i * 3.2, TY + 0.8, 1.6), 1.3, 1, jit=0.25, sq=(1, 0.8, 0.7))
    obj_from_bm('raim_planter', bm, [mat('stone', '#bdb7ab'), mat('hedge', '#4f8f4a')])

# ---------- 3. 산 ----------
# 도봉산처럼: 아래는 숲(초록), 위는 회색 화강암 봉우리. 앞 산줄기 + 멀리 푸르게 흐린 산줄기
def ridge(name, y0, y1, hmax, peaks, nx, ny, cols, seed):
    random.seed(seed)
    bm = bmesh.new()
    xs = [-760 + 1520 * i / nx for i in range(nx + 1)]
    ys = [y0 + (y1 - y0) * j / ny for j in range(ny + 1)]
    def h(x, y):
        t = (y - y0) / (y1 - y0)  # 0 앞 ~ 1 뒤
        hh = 0
        for (px, ph, pw) in peaks:
            hh = max(hh, ph * math.exp(-((x - px) / pw) ** 2))
        base = hh * max(0.0, math.sin(math.pi * min(1, t * 1.15))) ** 0.7
        n = noise.noise(Vector((x * 0.012, y * 0.02, seed))) * 0.22 + noise.noise(Vector((x * 0.04, y * 0.05, seed + 3))) * 0.08
        return max(0, base * (1 + n) + n * 6)
    grid = [[bm.verts.new((x + random.uniform(-6, 6), y + random.uniform(-4, 4), 0)) for x in xs] for y in ys]
    for row in grid:
        for v in row: v.co.z = h(v.co.x, v.co.y) - 1
    for j in range(ny):
        for i in range(nx):
            a, b, c, d = grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]
            if (i + j) % 2: bm.faces.new((a, b, c)); bm.faces.new((a, c, d))
            else: bm.faces.new((a, b, d)); bm.faces.new((b, c, d))
    for f in bm.faces:
        z = f.calc_center_median().z
        steep = 1 - abs(f.normal.z)
        rock = z > hmax * 0.68 + noise.noise(f.calc_center_median() * 0.05) * hmax * 0.12 or (steep > 0.62 and z > hmax * 0.45)
        f.material_index = (2 if random.random() < 0.5 else 3) if rock else (0 if random.random() < 0.6 else 1)
    o = obj_from_bm(name, bm, [mat(n, c) for n, c in cols])
    return o, h

def mountains():
    # 앞 산줄기: 가운데 RAIM 뒤는 낮게(건물이 보이게), 양옆과 뒤로 봉우리
    near_peaks = [(-330, 44, 70), (-210, 56, 55), (-140, 40, 45), (-60, 30, 60), (70, 33, 55), (160, 52, 50), (250, 62, 48), (350, 46, 70), (460, 38, 80)]
    o, h = ridge('mountain_near', 170, 340, 62, near_peaks, 90, 18,
                 [('forest', '#5a9a4c'), ('forest2', '#6aa755'), ('granite', '#a89e88'), ('granite2', '#978d79')], 11)
    far_peaks = [(-420, 74, 90), (-250, 88, 70), (-80, 80, 80), (90, 96, 60), (230, 84, 80), (400, 72, 90)]
    ridge('mountain_far', 380, 600, 96, far_peaks, 70, 12,
          [('far_forest', '#86b3a2'), ('far_forest2', '#8fbaa8'), ('far_rock', '#a3b3b4'), ('far_rock2', '#98a9ab')], 23)
    # 앞 산 숲에 소나무 (한 덩어리)
    bm = bmesh.new()
    for _ in range(900):
        x = random.uniform(-700, 700); y = random.uniform(170, 330)
        z = h(x, y) - 1
        if z < 2 or z > 30: continue
        s = random.uniform(1.8, 3.0)
        cone(bm, (x, y, z), s * 0.9, 0, s * 2.6, 5, 0)
    obj_from_bm('mountain_pines', bm, [mat('pine', '#3f7445')])

# ---------- 4. 나무·아파트·소품 ----------
def trees(bm, pts, greens):
    for (x, y, s) in pts:
        cone(bm, (x, y, 0), 0.45 * s, 0.3 * s, 3.2 * s, 6, 0)
        for k in range(3):
            blob(bm, (x + random.uniform(-1.1, 1.1) * s, y + random.uniform(-0.8, 0.8) * s, (3.6 + random.uniform(0, 1.4)) * s),
                 random.uniform(1.6, 2.3) * s, 1 + random.randrange(greens), jit=0.2)
def props():
    bm = bmesh.new()
    # 인도 뒤 가로수 (RAIM 앞은 비워 둠), 광장 둘레 작은 나무
    pts = [(x + random.uniform(-2, 2), 14 + random.uniform(-0.6, 0.6), random.uniform(0.95, 1.15)) for x in range(-150, 151, 13) if abs(x) > 34]
    pts += [(x, y, random.uniform(0.8, 1.05)) for x, y in [(-62, 30), (-58, 42), (48, 24), (52, 36), (-62, 44), (64, 46)]]
    pts += [(random.uniform(-260, 260), random.uniform(70, 140), random.uniform(1.0, 1.6)) for _ in range(70)]
    pts = [p for p in pts if not (abs(p[0]) < 44 and 30 < p[1] < 90)]  # 건물 앞 비움
    pts += [(-37, -27, 1.7), (-31, -33, 1.3), (37, -28, 1.6), (33, -35, 1.3)]
    trees(bm, pts, 3)
    obj_from_bm('trees', bm, [mat('trunk', '#7a5a42'), mat('leaf1', '#5ea353'), mat('leaf2', '#79b85e'), mat('leaf3', '#4c8c4b')])
    # 앞쪽 덤불·바위·풀
    bm = bmesh.new()
    for x in range(-150, 150, 7):
        if random.random() < 0.7: blob(bm, (x + random.uniform(-2, 2), -13.4 + random.uniform(-0.6, 0.6), 0.6), random.uniform(0.9, 1.5), random.randrange(2), jit=0.25, sq=(1.2, 1, 0.7))
        if random.random() < 0.25: blob(bm, (x + random.uniform(-3, 3), -15 + random.uniform(-2, 1), 0.3), random.uniform(0.6, 1.1), 2, jit=0.3, sq=(1.2, 1, 0.6))
        for _ in range(2):
            gx, gy = x + random.uniform(-3, 3), random.uniform(-19, -14.5)
            cone(bm, (gx, gy, 0), 0.35, 0, random.uniform(0.9, 1.6), 3, 3)
    for _ in range(60):
        x, y = random.uniform(-40, 40), random.uniform(-40, -16)
        if random.random() < 0.5: blob(bm, (x, y, 0.15), 0.3, 4 + random.randrange(2), sub=1, jit=0.1)
        else: cone(bm, (x, y, 0), 0.3, 0, random.uniform(0.7, 1.3), 3, 3)
    obj_from_bm('front_props', bm, [mat('bush', '#4f9a4b'), mat('bush2', '#68ad55'), mat('rock', '#b3b0a8'), mat('grass_tuft', '#5c9a4a'), mat('fl_pink', '#f29bb5', 0.6), mat('fl_yellow', '#f6d55c', 0.6)])
    # 꽃밭·덤불 (광장 양옆과 건물 둘레)
    bm = bmesh.new()
    for _ in range(140):
        side = random.choice((-1, 1))
        x = side * random.uniform(46, 90); y = random.uniform(14, 44)
        blob(bm, (x, y, 0.5), random.uniform(0.7, 1.4), random.randrange(2), jit=0.25, sq=(1.1, 1, 0.7))
        if random.random() < 0.6: blob(bm, (x + random.uniform(-1, 1), y + random.uniform(-1, 1), 1.1), 0.35, 2 + random.randrange(3), sub=1, jit=0.1)
    for k in range(60):  # 건물 양옆 화단 (입구 앞은 비움)
        lo = math.radians(random.uniform(48, 125)) * random.choice((-1, 1))
        rr = R_CUT * random.uniform(1.14, 1.3)
        x, y = B_C.x + math.sin(lo) * rr, B_C.y - math.cos(lo) * rr
        blob(bm, (x, y, 0.6), random.uniform(0.9, 1.4), random.randrange(2), jit=0.25, sq=(1.1, 1, 0.7))
        if random.random() < 0.5: blob(bm, (x, y - 0.6, 1.3), 0.35, 2 + random.randrange(3), sub=1, jit=0.1)
    obj_from_bm('flowers', bm, [mat('bush3', '#4c9447'), mat('bush4', '#63a850'), mat('fl_pink', '#f29bb5', 0.6), mat('fl_yellow', '#f6d55c', 0.6), mat('fl_white', '#f7f4ee', 0.6)])
    # 가로등
    bm = bmesh.new()
    for x in range(-140, 141, 28):
        box(bm, (x, 11.2, 3.5), (0.35, 0.35, 7), 0)
        box(bm, (x, 10.3, 7), (0.3, 2.2, 0.3), 0)
        blob(bm, (x, 9.3, 6.7), 0.45, 1, sub=1, jit=0)
    obj_from_bm('lamps', bm, [mat('pole', '#6d7a88'), glow('lamp_on', '#ffe2a0', 12, '#fff1b8') if TIME in ('sunset', 'night') else mat('lamp', '#fff1b8', 0.3)])
    if NIGHT:
        for x in range(-140, 141, 28): point(f'lamp{x}', (x, 9.3, 6.2), 900)
    # 아파트 (사진처럼 흰 고층 판상형): 양옆 뒤
    bm = bmesh.new()
    wr = random.Random(7)  # 창마다 같은 순서 → 낮에 켜진 창은 밤에도 켜짐 (밤엔 더 많이)
    for (x, y, w, h) in [(70, 150, 16, 30), (92, 172, 16, 34), (-108, 190, 16, 26), (118, 196, 16, 28)]:
        box(bm, (x, y, h / 2), (w, 10, h), 0)
        nc = 6
        for k in range(1, int(h / 3.2)):
            box(bm, (x, y - 5.25, k * 3.2 - 0.85), (w - 0.8, 0.5, 0.35), 2)  # 층 사이 띠(발코니)
            for c in range(nc):
                cx = x - w / 2 + (c + 0.5) * w / nc
                on = wr.random() < TP['lit']
                box(bm, (cx, y - 5.08, k * 3.2), (w / nc - 0.7, 0.3, 1.5), 3 if on else 1)
        box(bm, (x, y, h + 1.5), (w * 0.4, 6, 3), 2)
    lit_col = '#ffd27a'
    obj_from_bm('apartments', bm, [mat('apt', '#e2e0d8', 0.8), mat('apt_win', '#7f90a0', 0.3),
                                   mat('apt_roof', '#cfcac0'), glow('apt_lit', lit_col, max(1.2, TP['glow']), '#ffe6b0')])

# ---------- 렌더 ----------
def render(path, w=1600, h=900, samples=48):
    r = scene.render
    r.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
    r.filepath = path
    r.film_transparent = True
    r.image_settings.file_format = 'PNG'
    bpy.ops.render.render(write_still=True)

camera_and_light()
steps = [ground_and_road, raim, mountains, props]
for i, fn in enumerate(steps[:STEP]):
    fn()
    if not FINAL:
        render(os.path.join(OUT, f'step-{i + 1}.png'), 960, 540, 24)
if FINAL:
    render(os.path.join(OUT, 'final.png'), 1600, 900, 64)
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(os.path.join(OUT, 'parade_bg.blend')))
print('done', OUT)
