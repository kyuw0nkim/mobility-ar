# 퍼레이드(show.html) 배경 장면: RAIM(서울로봇인공지능과학관) 건물 + 바위산 + 나무·아파트·소품 (로우폴리)
# Blender를 파이썬 모듈(bpy)로 화면 없이 실행:  python3 tools/blender/parade_bg.py <출력 폴더> [단계 1~4] [--final]
#   단계마다 지금까지 만든 장면을 퍼레이드 카메라 시점으로 렌더(step-N.png), 끝에 parade_bg.blend 저장
# 좌표: three.js 퍼레이드와 같음 (z 위, x 화면 오른쪽, y 화면 안쪽, 차 길이 10). 차도는 y=-8.5~8.5, 인도는 ±8.5~11.9
import bpy, bmesh, math, random, sys, os
from mathutils import Vector, noise

args = [a for a in sys.argv[1:] if not a.startswith('--')]
OUT = args[0] if args else 'out'
STEP = int(args[1]) if len(args) > 1 else 4
FINAL = '--final' in sys.argv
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
    scene.view_settings.exposure = -0.35
    sd = bpy.data.lights.new('sun', 'SUN')
    sd.energy = 3.4; sd.angle = math.radians(7); sd.color = (1.0, 0.96, 0.9)
    sun = bpy.data.objects.new('sun', sd); coll.objects.link(sun)
    sun.rotation_euler = Vector((38, 52, -52)).to_track_quat('-Z', 'Y').to_euler()  # 왼쪽 앞 위에서
    w = bpy.data.worlds.new('world'); scene.world = w
    try: w.use_nodes = True
    except Exception: pass
    bg = w.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (*lin('#9fd3f2'), 1)
    bg.inputs['Strength'].default_value = 0.5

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
# 사진: 달걀(타원체) 몸체에 흰 판 격자. 큰 둥근 사각형 판 사이 짙은 이음선(정육면체를 공처럼 부풀린 격자),
# 군데군데 창 판, 꼭대기 작은 천창, 아래 어두운 유리 띠, 오른쪽 입구로 내려오는 흰 경사 지붕, 앞에 RAIM 글자
B_C, B_R, B_CUT = Vector((0, 62, 0)), Vector((33, 22, 16.5)), 3.4
def raim():
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=3, use_grid_fill=True)
    for v in bm.verts:
        n = v.co.normalized()
        v.co = Vector((n.x * B_R.x, n.y * B_R.y, n.z * B_R.z + 14.6))
    # 아래를 자름
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, B_CUT), plane_no=(0, 0, 1), clear_inner=True)
    panels = list(bm.faces)
    res = bmesh.ops.inset_individual(bm, faces=panels, thickness=0.32, depth=-0.12, use_even_offset=True)
    for f in res['faces']: f.material_index = 1  # 이음선
    # 판마다 잘게 (판 안 가는 격자처럼 각진 면) + 창 판·천창
    front = [f for f in panels if f.normal.y < -0.3 and 0.15 < f.normal.z < 0.75]
    random.shuffle(front)
    wins = set(front[:5])
    top = max(panels, key=lambda f: f.calc_center_median().z)
    for f in panels:
        f.material_index = 2 if f in wins else 3 if f is top else 0
    bmesh.ops.subdivide_edges(bm, edges=list({e for f in panels for e in f.edges}), cuts=3, use_grid_fill=True)
    # 판 안 가는 격자선 (사진의 작은 판들)
    small = [f for f in bm.faces if f.material_index in (0, 2)]
    res = bmesh.ops.inset_individual(bm, faces=small, thickness=0.07, depth=-0.015)
    for f in res['faces']: f.material_index = 4 if f.material_index == 0 else 5
    o = obj_from_bm('raim_shell', bm, [mat('raim_white', '#f4f5f3', 0.7), mat('raim_seam', '#59616a', 0.6), mat('raim_win', '#7f97a8', 0.3, 0.1), mat('raim_dark', '#2c333b'), mat('raim_line', '#cdd2d5', 0.7), mat('raim_winline', '#e8ecee', 0.6)], B_C)
    # 아래 유리 띠 + 입구
    bm = bmesh.new()
    seg = 40
    rx, ry = B_R.x * 0.82, B_R.y * 0.8
    res = bmesh.ops.create_circle(bm, cap_ends=True, segments=seg, radius=1)
    for v in res['verts']: v.co = Vector((v.co.x * rx, v.co.y * ry, 0))
    ext = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    for v in [e for e in ext['geom'] if isinstance(e, bmesh.types.BMVert)]: v.co.z = B_CUT + 0.6
    for f in bm.faces: f.material_index = 0
    # 오른쪽 입구: 흰 경사 지붕(날개)과 그 아래 어두운 입구
    wing = box(bm, (B_R.x * 0.78, -4, 4.2), (20, 12, 0.9), 1)
    th = math.radians(-17)
    for v in wing:
        p = v.co - Vector((B_R.x * 0.78 - 10, -4, 4.2))
        v.co = Vector((B_R.x * 0.78 - 10 + p.x * math.cos(th) - p.z * math.sin(th), p.y - 4, 4.2 + p.x * math.sin(th) + p.z * math.cos(th)))
    box(bm, (B_R.x * 0.72, -6, 1.6), (9, 6, 3.2), 0)
    for side in (-1, 1):  # 날개 옆 흰 벽
        box(bm, (B_R.x * 0.86, -4 + side * 5.6, 2.6), (14, 0.7, 5.2 - (side > 0) * 1.2), 1)
    obj_from_bm('raim_base', bm, [mat('glass_dark', '#26303a', 0.15, 0.2, 0.6), mat('raim_white', '#f2f3f1')], B_C)
    # RAIM 글자 + 낮은 화단
    td = bpy.data.curves.new('raim_text', 'FONT')
    td.body = 'RAIM'; td.size = 6.5; td.extrude = 0.55; td.bevel_depth = 0.06; td.align_x = 'CENTER'
    td.space_character = 1.08
    t = bpy.data.objects.new('raim_text', td); coll.objects.link(t)
    t.location = (-6, B_C.y - B_R.y - 9, 1.3); t.rotation_euler = (math.radians(90), 0, 0)
    td.materials.append(mat('sign_white', '#fbfbfa', 0.4))
    bm = bmesh.new()
    box(bm, (-6, B_C.y - B_R.y - 8.5, 0.6), (30, 3, 1.2), 0)
    for i in range(9): blob(bm, (-19 + i * 3.2, B_C.y - B_R.y - 8.2, 1.6), 1.3, 1, jit=0.25, sq=(1, 0.8, 0.7))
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
        if x > B_R.x * 0.5: continue  # 입구 쪽 비움
        blob(bm, (x, y, 0.6), random.uniform(0.9, 1.4), random.randrange(2), jit=0.25, sq=(1.1, 1, 0.7))
        if random.random() < 0.5: blob(bm, (x, y - 0.6, 1.3), 0.35, 2 + random.randrange(3), sub=1, jit=0.1)
    obj_from_bm('flowers', bm, [mat('bush3', '#4c9447'), mat('bush4', '#63a850'), mat('fl_pink', '#f29bb5', 0.6), mat('fl_yellow', '#f6d55c', 0.6), mat('fl_white', '#f7f4ee', 0.6)])
    # 가로등
    bm = bmesh.new()
    for x in range(-140, 141, 28):
        box(bm, (x, 11.2, 3.5), (0.35, 0.35, 7), 0)
        box(bm, (x, 10.3, 7), (0.3, 2.2, 0.3), 0)
        blob(bm, (x, 9.3, 6.7), 0.45, 1, sub=1, jit=0)
    obj_from_bm('lamps', bm, [mat('pole', '#6d7a88'), mat('lamp', '#fff1b8', 0.3)])
    # 아파트 (사진처럼 흰 고층 판상형): 양옆 뒤
    bm = bmesh.new()
    for (x, y, w, h) in [(70, 150, 16, 30), (92, 172, 16, 34), (-108, 190, 16, 26), (118, 196, 16, 28)]:
        box(bm, (x, y, h / 2), (w, 10, h), 0)
        for k in range(1, int(h / 3.2)):
            box(bm, (x, y - 5.1, k * 3.2), (w - 1.6, 0.5, 0.9), 1)  # 창 띠
        box(bm, (x, y, h + 1.5), (w * 0.4, 6, 3), 2)
    obj_from_bm('apartments', bm, [mat('apt', '#e2e0d8', 0.8), mat('apt_win', '#8697a6', 0.4), mat('apt_roof', '#cfcac0')])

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
