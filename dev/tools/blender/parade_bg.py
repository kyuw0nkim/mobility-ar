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
# 사진: 둥근 달걀 몸체. 흰 큰 판(조금 부푼 둥근 사각형)마다 가는 격자(작은 판), 큰 판 사이는 짙은 가는 틈(만나는 곳이 별 모양),
# 군데군데 구멍 뚫린 그릴 판, 아래 어두운 유리 띠, 앞쪽에 흰 물결 모양 입구 지붕
B_C, B_R, B_CUT, B_Z = Vector((0, 62, 0)), Vector((33, 22, 19.5)), 3.6, 15.6
PN, PM, GAP, BULGE = 4, 12, 0.0085, 0.012  # 면마다 큰 판 4x4, 판마다 12x12 칸, 틈(정육면체 좌표), 부푼 정도

def panel_shader(m, k, line, base, bump):
    """판 UV(0~1)로 가는 격자선 + 살짝 오목한 선 (렌더용)"""
    nt = m.node_tree; N = nt.nodes; L = nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord'); sep = N.new('ShaderNodeSeparateXYZ'); L.new(tc.outputs['UV'], sep.inputs[0])
    outs = []
    for ax in ('X', 'Y'):
        mul = N.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = k
        L.new(sep.outputs[ax], mul.inputs[0])
        fr = N.new('ShaderNodeMath'); fr.operation = 'PINGPONG'; fr.inputs[1].default_value = 0.5
        L.new(mul.outputs[0], fr.inputs[0])
        lt = N.new('ShaderNodeMath'); lt.operation = 'LESS_THAN'; lt.inputs[1].default_value = 0.035
        L.new(fr.outputs[0], lt.inputs[0]); outs.append(lt)
    mx = N.new('ShaderNodeMath'); mx.operation = 'MAXIMUM'
    L.new(outs[0].outputs[0], mx.inputs[0]); L.new(outs[1].outputs[0], mx.inputs[1])
    mix = N.new('ShaderNodeMix'); mix.data_type = 'RGBA'
    mix.inputs[6].default_value = (*lin(base), 1); mix.inputs[7].default_value = (*lin(line), 1)
    L.new(mx.outputs[0], mix.inputs[0]); L.new(mix.outputs[2], b.inputs['Base Color'])
    bp = N.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = bump; bp.invert = True
    L.new(mx.outputs[0], bp.inputs['Height']); L.new(bp.outputs['Normal'], b.inputs['Normal'])

def cube_pt(face, u, v):
    ax, sg = face
    p = [0, 0, 0]; o = [i for i in range(3) if i != ax]
    p[ax] = sg; p[o[0]] = u; p[o[1]] = v * sg
    x, y, z = p  # 정육면체 → 공 (고르게 펴지는 식)
    return Vector((x * math.sqrt(1 - y * y / 2 - z * z / 2 + y * y * z * z / 3),
                   y * math.sqrt(1 - z * z / 2 - x * x / 2 + z * z * x * x / 3),
                   z * math.sqrt(1 - x * x / 2 - y * y / 2 + x * x * y * y / 3)))

def raim():
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    random.seed(9)
    faces = [(a, sg) for a in range(3) for sg in (-1, 1)]
    panels = []
    for face in faces:
        for pi in range(PN):
            for pj in range(PN):
                u0, u1 = -1 + 2 * pi / PN + GAP, -1 + 2 * (pi + 1) / PN - GAP
                v0, v1 = -1 + 2 * pj / PN + GAP, -1 + 2 * (pj + 1) / PN - GAP
                grid = []
                for i in range(PM + 1):
                    row = []
                    for j in range(PM + 1):
                        a, b = i / PM, j / PM
                        n = cube_pt(face, u0 + (u1 - u0) * a, v0 + (v1 - v0) * b)
                        n *= 1 + BULGE * (math.sin(math.pi * a) * math.sin(math.pi * b)) ** 0.5
                        v = bm.verts.new((n.x * B_R.x, n.y * B_R.y, n.z * B_R.z + B_Z))
                        row.append((v, a, b))
                    grid.append(row)
                fs = []
                for i in range(PM):
                    for j in range(PM):
                        q = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]
                        try: f = bm.faces.new([x[0] for x in q])
                        except ValueError: continue
                        f.smooth = True
                        for lp, (_, a, b) in zip(f.loops, q): lp[uvl].uv = (a, b)
                        fs.append(f)
                panels.append(fs)
    bm.normal_update()
    # 바깥을 향하게 (면 방향 맞추기)
    for f in bm.faces:
        if f.normal.dot(f.calc_center_median() - Vector((0, 0, B_Z))) < 0: f.normal_flip()
    # 그릴 판: 앞쪽 중간 높이에서 몇 개 (사진의 구멍 뚫린 판), 꼭대기 천창
    def ctr(fs): return sum((f.calc_center_median() for f in fs), Vector()) / len(fs)
    front = [p for p in panels if ctr(p).y < -B_R.y * 0.5 and B_Z - 4 < ctr(p).z < B_Z + 12]
    random.shuffle(front)
    for p in front[:4]:
        for f in p:
            uv = [lp[uvl].uv for lp in f.loops]
            cu, cv = sum(x[0] for x in uv) / 4, sum(x[1] for x in uv) / 4
            if 0.25 < cu < 0.75 and 0.3 < cv < 0.7: f.material_index = 1
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, B_CUT), plane_no=(0, 0, 1), clear_inner=True)
    white = mat('raim_white', '#f5f6f4', 0.55); panel_shader(white, 6, '#d3d8dc', '#f5f6f4', 0.25)
    grille = mat('raim_grille', '#eef1f2', 0.6); panel_shader(grille, 26, '#c3cacf', '#eef1f2', 0.15)
    obj_from_bm('raim_shell', bm, [white, grille], B_C)
    # 안쪽 짙은 껍질 (큰 판 사이 틈으로 보임 = 이음선)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=32, radius=1)
    for v in bm.verts: v.co = Vector((v.co.x * B_R.x * 0.993, v.co.y * B_R.y * 0.993, v.co.z * B_R.z * 0.993 + B_Z))
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, B_CUT), plane_no=(0, 0, 1), clear_inner=True)
    for f in bm.faces: f.smooth = True
    obj_from_bm('raim_seams', bm, [mat('raim_seam', '#7d878f', 0.5)], B_C)
    # 아래 유리 띠
    bm = bmesh.new()
    rx, ry = B_R.x * 0.8, B_R.y * 0.78
    res = bmesh.ops.create_circle(bm, cap_ends=True, segments=48, radius=1)
    for v in res['verts']: v.co = Vector((v.co.x * rx, v.co.y * ry, 0))
    ext = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]: v.co.z = B_CUT + 0.8
    for f in bm.faces: f.material_index = 0
    obj_from_bm('raim_base', bm, [glow('glass_lit', '#ffd99a', TP['glow'] * 0.12, '#28323c') if TIME != 'day' and TIME != 'morning' else mat('glass_dark', '#28323c', 0.15, 0.2, 0.6)], B_C)
    if NIGHT:  # 건물을 아래에서 비추는 조명
        for k in range(10):
            a = math.pi * (1.1 + 0.8 * k / 9)
            point(f'uplight{k}', (B_C.x + math.cos(a) * B_R.x * 1.15, B_C.y + math.sin(a) * B_R.y * 1.15, 0.4), 450, (0.85, 0.92, 1.0), 2.5)
    # 앞 흰 물결 입구 지붕: 왼쪽은 땅에서 시작해 올라갔다가 오른쪽으로 길게 내려옴, 가운데 아래가 입구
    bm = bmesh.new()
    x0, x1, xa, H, th = -12.0, 42.0, 6.0, 7.6, 1.3
    yf = -ry - 4.0; D = 7.5
    def zf(x):  # 앞 가장자리 높이 (아치)
        t = (x - x0) / (xa - x0) if x < xa else 1 - (x - xa) / (x1 - xa)
        t = max(0.0, min(1.0, t))
        return H * (math.sin(t * math.pi / 2) ** (0.9 if x < xa else 1.5))
    def zb(x):  # 뒤 가장자리 (건물 쪽으로 올라감: 지붕 면이 보는 쪽으로 기울어 넓게 보임)
        z = zf(x)
        return z + 5.5 * (z / H) ** 0.6
    K = 72
    tf, tb, bf = [], [], []
    for i in range(K + 1):
        x = x0 + (x1 - x0) * i / K
        tf.append(bm.verts.new((x, yf, zf(x)))); tb.append(bm.verts.new((x, yf + D, zb(x))))
        bf.append(bm.verts.new((x, yf + 0.4, max(0.0, zf(x) - th))))
    for i in range(K):
        for q in ((tf[i], tf[i + 1], tb[i + 1], tb[i]), (bf[i], bf[i + 1], tf[i + 1], tf[i])):
            f = bm.faces.new(q); f.smooth = True; f.material_index = 0
    # 아치 아래 입구 유리벽 (조금 들어간 자리)
    gw = []
    for i in range(K + 1):
        x = x0 + (x1 - x0) * i / K
        z = max(0.0, zf(x) - th - 0.1)
        gw.append((bm.verts.new((x, yf + 2.5, 0)), bm.verts.new((x, yf + 2.5, z))))
    for i in range(K):
        if gw[i][1].co.z < 0.3 and gw[i + 1][1].co.z < 0.3: continue
        f = bm.faces.new((gw[i][0], gw[i + 1][0], gw[i + 1][1], gw[i][1])); f.material_index = 1
    obj_from_bm('raim_entrance', bm, [mat('canopy', '#f4f4f1', 0.6), glow('glass_lit', '#ffd99a', TP['glow'] * 0.12, '#28323c') if TIME in ('sunset', 'night') else mat('glass_dark', '#28323c')], B_C)
    # RAIM 글자 (굵게: Pretendard ExtraBold) + 낮은 화단
    td = bpy.data.curves.new('raim_text', 'FONT')
    try: td.font = bpy.data.fonts.load(FONT_BOLD)
    except Exception: td.offset = 0.12
    td.body = 'RAIM'; td.size = 6.8; td.extrude = 0.7; td.bevel_depth = 0.05; td.align_x = 'CENTER'
    td.space_character = 1.05
    t = bpy.data.objects.new('raim_text', td); coll.objects.link(t)
    TX = -24
    t.location = (TX, B_C.y - B_R.y - 9.5, 1.3); t.rotation_euler = (math.radians(90), 0, 0)
    td.materials.append(glow('sign_lit', '#fff6e6', 2.2, '#fbfbfa') if NIGHT else mat('sign_white', '#fbfbfa', 0.4))
    bm = bmesh.new()
    box(bm, (TX, B_C.y - B_R.y - 9, 0.6), (26, 3, 1.2), 0)
    for i in range(8): blob(bm, (TX - 11 + i * 3.2, B_C.y - B_R.y - 8.7, 1.6), 1.3, 1, jit=0.25, sq=(1, 0.8, 0.7))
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
    pts += [(x, y, random.uniform(0.8, 1.05)) for x, y in [(-48, 22), (-44, 34), (48, 24), (52, 36), (-62, 44), (64, 46)]]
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
    for k in range(48):  # 건물 앞 화단 띠
        a = math.pi * (1.08 + 0.84 * k / 47)
        x, y = B_C.x + math.cos(a) * B_R.x * 0.98, B_C.y + math.sin(a) * B_R.y * 0.98
        if x > -12: continue  # 입구 지붕 쪽 비움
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
