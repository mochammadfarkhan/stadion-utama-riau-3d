"""
Hijab sederhana untuk karakter wanita Mixamo (dipanggil konverter Mixamo sebelum decimate/atlas).

add_hijab(armature, meshes, color=(1,1,1), hair_materials=("hair",)):
  1. Hapus faset ber-material rambut (nama memuat salah satu hair_materials, tanpa beda huruf besar/kecil;
     bulu mata/alis/mata dikecualikan). Mesh yang jadi kosong dibuang (dan dikeluarkan dari daftar meshes).
     Lalu hapus utuh mesh (selain yang terbesar) yang NAMA OBJEK-nya rambut (HAIR_OBJECT_TOKENS, mis. "Ponytail")
     + peringatan. Bila tak ada yang terhapus sama sekali: RuntimeError (varian hijab tidak dibuat, karena
     rambut yang berbagi material dengan badan akan menembus kain). Peringatan dikumpulkan di WARNINGS.
  2. Ukur kepala/leher/bahu DARI DATA: verteks berbobot mixamorig:Head >= 0.5 (tengkorak, dagu, mata),
     posisi tulang Head/Neck/Spine2/LeftArm, dan penampang badan per ketinggian (penghalang).
  3. Bangun mesh "hijab" dari cincin melintang: bagian atas = bola polar di sekitar pusat kepala yang
     membungkus tengkorak (+9 % + 4 mm), bagian bawah = cincin silindris yang menyempit sedikit di leher
     lalu melebar seperti lonceng ke dada/punggung (±22 cm di bawah dagu) dan bertumpu di bahu.
     Tiap cincin dijaga tidak masuk penghalang badan (+celah). Bukaan wajah oval (kening atas → bawah
     dagu) dipotong lalu tepinya dipaskan ke kurva oval dan diberi lipatan tepi (hem) ke dalam.
  4. Bobot: Head 1 di atas dagu, Neck di peralihan, Spine2 (+Left/RightShoulder di sisi) di bawah,
     transisi smoothstep; maksimum 4 pengaruh, ternormalisasi. Modifier Armature + anak armature.

Konvensi masukan: meter, Z-atas, karakter menghadap -Y, kaki di z=0, pose rest; +X = sisi KIRI karakter
(tulang Left* di +X, sesuai Mixamo). Hasil <= 1500 segitiga, satu material "hijab" (warna polos).

Uji cepat pada .blend yang sedang dibuka (mencetak ringkasan angka):
  blender -b <file.blend> --python-expr "import runpy;print(runpy.run_path(r'<skrip ini>')['build']())"
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

P = 'mixamorig:'
NM = 32          # meridian (keliling); θ=0 tepat di depan (-Y) agar simetris
NU = 10          # cincin bola atas (kutub → ekuator setinggi telinga)
NL = 10          # cincin bawah (ekuator → tepi bawah)
SKULL_SCALE = 1.09   # bungkus tengkorak: 9 % lebih besar ...
SKULL_GAP = 0.004    # ... + 4 mm
BODY_GAP = 0.022     # celah minimum ke badan/leher/bahu di bagian jatuh
EXCLUDE_HAIR = ('lash', 'brow', 'eye')  # jangan hapus bulu mata/alis/mata walau namanya memuat "hair"
# cadangan bila tak ada MATERIAL rambut: nama OBJEK mesh yang jelas rambut → seluruh mesh dihapus
HAIR_OBJECT_TOKENS = ('hair', 'ponytail', 'pigtail', 'braid', 'bangs', 'fringe', 'hairbun', 'bun_', 'updo')
TRI_BUDGET = 1500
WARNINGS = []  # peringatan add_hijab terakhir (dibaca konverter; juga dicetak)


def _warn(msg):
    WARNINGS.append(msg)
    print('PERINGATAN (hijab):', msg)


def _smooth(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _is_hair(name, tokens):
    n = (name or '').lower()
    return any(t.lower() in n for t in tokens) and not any(e in n for e in EXCLUDE_HAIR)


def _remove_hair(meshes, tokens):
    """Hapus faset rambut; buang mesh yang kosong. Mengubah daftar meshes di tempat. Kembali: faset terhapus."""
    removed = 0
    for ob in list(meshes):
        me = ob.data
        idx = {i for i, m in enumerate(me.materials) if m and _is_hair(m.name, tokens)}
        if not idx:
            continue
        bm = bmesh.new()
        bm.from_mesh(me)
        faces = [f for f in bm.faces if f.material_index in idx]
        removed += len(faces)
        if faces:
            bmesh.ops.delete(bm, geom=faces, context='FACES')
        bm.to_mesh(me)
        bm.free()
        if len(me.polygons) == 0:
            meshes.remove(ob)
            bpy.data.objects.remove(ob, do_unlink=True)
            if me.users == 0:
                bpy.data.meshes.remove(me)
            continue
        # buang slot material rambut yang kini tak terpakai (indeks faset digeser Blender)
        used = {p.material_index for p in me.polygons}
        for i in sorted(idx, reverse=True):
            if i not in used:
                try:
                    me.materials.pop(index=i)
                except Exception:
                    pass
    return removed


def _remove_hair_objects(meshes, tokens):
    """Cadangan: hapus seluruh mesh yang NAMA OBJEK/DATA-nya rambut (mis. "Ponytail"). Kembali: nama terhapus."""
    gone = []
    main = max(meshes, key=lambda o: len(o.data.polygons)) if meshes else None
    for ob in list(meshes):
        if ob is main:
            continue  # mesh terbesar (badan) tidak pernah dihapus utuh
        nm =ob.name.lower() + ' ' + (ob.data.name.lower() if ob.data else '')
        if any(t in nm for t in tokens) and not any(e in nm for e in EXCLUDE_HAIR):
            me = ob.data
            gone.append(ob.name)
            meshes.remove(ob)
            bpy.data.objects.remove(ob, do_unlink=True)
            if me is not None and me.users == 0:
                bpy.data.meshes.remove(me)
    return gone


def _world_verts(ob):
    n = len(ob.data.vertices)
    co = np.empty(n * 3, dtype=np.float64)
    ob.data.vertices.foreach_get('co', co)
    co = co.reshape(n, 3)
    m = np.array(ob.matrix_world)
    return co @ m[:3, :3].T + m[:3, 3]


def _group_weights(ob, gname):
    """Bobot verteks untuk satu vertex group (0 bila tidak ada)."""
    w = np.zeros(len(ob.data.vertices))
    g = ob.vertex_groups.get(gname)
    if g is None:
        return w
    gi = g.index
    for v in ob.data.vertices:
        for e in v.groups:
            if e.group == gi:
                w[v.index] = e.weight
                break
    return w


def _measure(armature, meshes):
    mw = armature.matrix_world
    bones = armature.data.bones

    def bh(n, tail=False):
        b = bones.get(P + n)
        if b is None:
            return None
        return np.array(mw @ (b.tail_local if tail else b.head_local))

    head_b, neck_b, sp2_b = bh('Head'), bh('Neck'), bh('Spine2')
    larm, rarm = bh('LeftArm'), bh('RightArm')
    if head_b is None or neck_b is None:
        raise RuntimeError('armature tanpa tulang mixamorig:Head/Neck')
    if sp2_b is None:
        sp2_b = neck_b - np.array([0, 0, 0.15])
    arm_x = max(abs(larm[0]) if larm is not None else 0.16, abs(rarm[0]) if rarm is not None else 0.16)

    head_pts, eye_pts, all_pts = [], [], []
    for ob in meshes:
        co = _world_verts(ob)
        all_pts.append(co)
        hw = _group_weights(ob, P + 'Head')
        head_pts.append(co[hw >= 0.5])
        me = ob.data
        eye_idx = {i for i, m in enumerate(me.materials) if m and 'eye' in m.name.lower()
                   and 'lash' not in m.name.lower() and 'brow' not in m.name.lower()}
        if eye_idx:
            vs = set()
            for p in me.polygons:
                if p.material_index in eye_idx:
                    vs.update(p.vertices)
            if vs:
                eye_pts.append(co[sorted(vs)])
    H = np.concatenate(head_pts) if head_pts else np.zeros((0, 3))
    if len(H) < 20:  # cadangan: verteks di atas tulang Head
        A = np.concatenate(all_pts)
        H = A[A[:, 2] >= head_b[2]]
    A = np.concatenate(all_pts)

    z_top = H[:, 2].max()
    rx = (H[:, 0].max() - H[:, 0].min()) / 2
    cx = (H[:, 0].max() + H[:, 0].min()) / 2
    # dagu: titik terendah di bagian depan-tengah kepala
    upper = H[H[:, 2] > head_b[2] + 0.4 * (z_top - head_b[2])]
    cy = (upper[:, 1].min() + upper[:, 1].max()) / 2 if len(upper) else H[:, 1].mean()
    ry = (H[:, 1].max() - H[:, 1].min()) / 2
    front = H[(H[:, 1] < cy - 0.45 * ry) & (np.abs(H[:, 0] - cx) < 0.35 * rx)]
    z_chin = front[:, 2].min() if len(front) else head_b[2]
    if eye_pts:
        z_eye = np.concatenate(eye_pts)[:, 2].mean()
    else:
        z_eye = z_chin + 0.45 * (z_top - z_chin)
    hh = z_top - z_chin
    zc = z_chin + 0.42 * hh  # pusat bola atas ≈ setinggi telinga

    # penghalang badan (lengan T-pose di luar sendi bahu diabaikan)
    obst = A[(np.abs(A[:, 0] - cx) <= arm_x + 0.02) & (A[:, 2] < zc + 0.02)]
    # puncak bahu (trapezius) di antara leher dan sendi bahu
    sh = A[(np.abs(A[:, 0] - cx) > 0.45 * arm_x) & (np.abs(A[:, 0] - cx) < 0.85 * arm_x)
           & (A[:, 2] < neck_b[2] + 0.05) & (A[:, 2] > sp2_b[2])]
    z_sh = np.percentile(sh[:, 2], 98) if len(sh) else neck_b[2]
    drop = float(np.clip(0.8 * hh, 0.20, 0.25))
    # oval bukaan wajah (koordinat x relatif cx, z dunia)
    oval = dict(n=2.3, ax=0.74 * rx,
                zt=z_eye + 0.50 * (z_top - z_eye),   # kening atas tertutup
                zb=z_chin - 0.012)                    # sedikit di bawah dagu
    oval['zm'] = (oval['zt'] + oval['zb']) / 2
    oval['az'] = (oval['zt'] - oval['zb']) / 2
    return dict(oval=oval, H=H, obst=obst, c=np.array([cx, cy, zc]), rx=rx, ry=ry, z_top=z_top, z_chin=z_chin,
                z_eye=z_eye, hh=hh, head_z=head_b[2], neck_z=neck_b[2], sp2_z=sp2_b[2], arm_x=arm_x,
                z_side=z_sh - 0.035, z_front=z_chin - drop, z_back=z_chin - drop + 0.03)


def _dirs_xy(theta):
    return np.sin(theta), -np.cos(theta)  # θ=0 → -Y (depan), θ=π/2 → +X (kiri karakter)


def _cyl_max(pts, cx, cy, theta, z, dz, dth):
    """Jari-jari horizontal maksimum titik pts di sektor (θ±dth, z±dz) terhadap sumbu (cx,cy)."""
    if len(pts) == 0:
        return 0.0
    sel = pts[np.abs(pts[:, 2] - z) < dz]
    if len(sel) == 0:
        return 0.0
    dx, dy = sel[:, 0] - cx, sel[:, 1] - cy
    ang = np.arctan2(dx, -dy)
    d = np.abs((ang - theta + np.pi) % (2 * np.pi) - np.pi)
    sel_r = np.hypot(dx, dy)[d < dth]
    return float(sel_r.max()) if len(sel_r) else 0.0


def _smooth_grid(R, passes, wrap_only=False):
    for _ in range(passes):
        S = R.copy()
        S = 0.5 * S + 0.25 * (np.roll(S, 1, axis=1) + np.roll(S, -1, axis=1))
        if not wrap_only and R.shape[0] > 2:
            S[1:-1] = 0.5 * S[1:-1] + 0.25 * (S[:-2] + S[2:])
        R = S
    return R


def _build_shape(m):
    cx, cy, zc = m['c']
    th = np.arange(NM) * (2 * np.pi / NM)
    sx, sy = _dirs_xy(th)

    # --- bagian atas: bola polar, jari-jari dari tengkorak ---
    H = m['H']
    # fitur wajah (hidung, bibir) tidak ikut menentukan bungkus: tepi bukaan tidak menonjol ke depan
    face = (H[:, 1] < cy - 0.3 * m['ry']) & (_oval_q(H[:, 0] - cx, H[:, 2], m['oval']) < 0.9)
    V = H[~face] - m['c']
    nV = np.linalg.norm(V, axis=1)
    U = V / np.maximum(nV[:, None], 1e-9)
    cone = math.cos(math.radians(14))
    phis = np.array([(math.pi / 2) * k / NU for k in range(NU + 1)])
    Ru = np.zeros((NU + 1, NM))
    for k, ph in enumerate(phis):
        for j in range(NM):
            d = np.array([math.sin(ph) * sx[j], math.sin(ph) * sy[j], math.cos(ph)])
            s = nV[(U @ d) > cone]
            Ru[k, j] = s.max() if len(s) else 0.0
    # isi sektor kosong dengan rata-rata keliling
    for k in range(NU + 1):
        row = Ru[k]
        if (row > 0).any():
            row[row == 0] = row[row > 0].mean()
        else:
            row[:] = 0.6 * m['hh']
    Ru = np.maximum(Ru, _smooth_grid(Ru, 2))  # haluskan tanpa menyusut
    Ru = _smooth_grid(Ru, 1)  # satu lintasan murni: puncak kepala membulat, tanpa benjol
    Ru = Ru * SKULL_SCALE + SKULL_GAP
    Ru[0, :] = Ru[0].mean()

    # --- bagian bawah: cincin silindris ekuator → tepi bawah ---
    req = Ru[NU]  # jari-jari horizontal di ekuator
    cth = np.cos(th)
    p = np.abs(cth) ** 1.5
    zfb = np.where(cth >= 0, m['z_front'], m['z_back'])
    zb = m['z_side'] + (zfb - m['z_side']) * p          # tepi bawah: rendah di depan/belakang, tinggi di bahu
    ob = m['obst']
    dth = (2 * np.pi / NM) * 0.75
    Z = np.zeros((NL + 1, NM))
    Rl = np.zeros((NL + 1, NM))
    Floor = np.zeros((NL + 1, NM))
    rbot = np.array([_cyl_max(ob, cx, cy, th[j], zb[j], 0.03, dth) for j in range(NM)]) + BODY_GAP + 0.012
    rbot += 0.012 * np.abs(cth)  # sedikit lebih bervolume di depan/belakang (kain berlipat)
    for k in range(NL + 1):
        u = k / NL
        Z[k] = zc - (zc - zb) * u
        for j in range(NM):
            fb = _cyl_max(ob, cx, cy, th[j], Z[k, j], 0.025, dth)
            fh = _cyl_max(H, cx, cy, th[j], Z[k, j], 0.02, dth)
            Floor[k, j] = max(fb + BODY_GAP, fh * SKULL_SCALE + SKULL_GAP)
        rneck = np.maximum(0.82 * req, Floor[k])
        if u <= 0.35:
            r = req + (rneck - req) * _smooth(u / 0.35)
        else:
            v = (u - 0.35) / 0.65
            r = rneck + (rbot - rneck) * v ** 1.6   # lonceng: lambat lalu melebar
        Rl[k] = r
    Rl[0] = req
    Rl = _smooth_grid(Rl, 2)
    Rl = np.maximum(Rl, Floor)
    Rl[0] = req
    # lipatan halus: makin ke bawah makin terasa, sepi di depan-tengah
    for k in range(NL + 1):
        u = k / NL
        Rl[k] *= 1.0 + 0.035 * u * u * np.sin(7 * th + 0.6) * (0.4 + 0.6 * np.abs(np.sin(th)))
    Z[NL] += 0.008 * np.sin(7 * th + 0.6) * np.abs(np.sin(th))

    # --- verteks ---
    verts = [(cx, cy, zc + Ru[0, 0])]
    for k in range(1, NU + 1):
        ph = phis[k]
        for j in range(NM):
            r = Ru[k, j]
            verts.append((cx + r * math.sin(ph) * sx[j], cy + r * math.sin(ph) * sy[j], zc + r * math.cos(ph)))
    for k in range(1, NL + 1):
        for j in range(NM):
            r = Rl[k, j]
            verts.append((cx + r * sx[j], cy + r * sy[j], Z[k, j]))
    return verts, Rl[NL], zb


def _ring(k, j):
    """Indeks verteks cincin k (1..NU+NL), meridian j."""
    return 1 + (k - 1) * NM + (j % NM)


def _oval_q(x, z, o):
    ax = o['ax'] * (1.0 - 0.30 * np.clip((o['zm'] - z) / o['az'], 0, 1) ** 1.5)
    return ((np.abs(x) / ax) ** o['n'] + (np.abs(z - o['zm']) / o['az']) ** o['n']) ** (1.0 / o['n'])


def _snap_to_oval(x, z, o):
    lo, hi = 0.0, 4.0
    for _ in range(30):
        s = (lo + hi) / 2
        if _oval_q(s * x, o['zm'] + s * (z - o['zm']), o) < 1.0:
            lo = s
        else:
            hi = s
    s = (lo + hi) / 2
    return s * x, o['zm'] + s * (z - o['zm'])


def _material(color):
    mat = bpy.data.materials.get('hijab') or bpy.data.materials.new('hijab')
    mat.use_nodes = True
    col = (color[0], color[1], color[2], 1.0)
    try:
        bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        for nm, val in (('Base Color', col), ('Roughness', 1.0), ('Metallic', 0.0)):
            sock = bsdf.inputs.get(nm)
            if sock is not None:
                sock.default_value = val
        # lepas tekstur apa pun yang mungkin tersambung
        for ln in list(mat.node_tree.links):
            if ln.to_node == bsdf:
                mat.node_tree.links.remove(ln)
    except StopIteration:
        pass
    mat.diffuse_color = col
    mat.roughness = 1.0
    mat.metallic = 0.0
    mat.use_backface_culling = False
    return mat


def add_hijab(armature, meshes, color=(1, 1, 1), hair_materials=("hair",)):
    """Beri hijab pada karakter wanita Mixamo dan hapus rambutnya. Kembali: objek mesh "hijab"."""
    WARNINGS.clear()
    if not isinstance(meshes, list):
        meshes = list(meshes)
    removed = _remove_hair(meshes, hair_materials)
    # mesh rambut yang materialnya tak bernama rambut (mis. objek "Ponytail" ber-material "Ch22_Mat") juga dihapus
    gone = _remove_hair_objects(meshes, HAIR_OBJECT_TOKENS)
    if gone:
        _warn(f'rambut dihapus lewat NAMA OBJEK (material tak cocok {list(hair_materials)}): {", ".join(gone)}')
    if not removed and not gone:
        # rambut berbagi material/mesh dengan badan atau bernama lain: varian hijab akan tertembus rambut
        raise RuntimeError(f'rambut tidak ditemukan (tak ada material {list(hair_materials)} '
                           f'atau objek {HAIR_OBJECT_TOKENS[:4]}…) → varian hijab TIDAK dibuat')
    if not meshes:
        raise RuntimeError('tidak ada mesh badan tersisa setelah rambut dihapus')
    m = _measure(armature, meshes)
    cx, cy, zc = m['c']
    verts, rbot, zb = _build_shape(m)

    bm = bmesh.new()
    bv = [bm.verts.new(v) for v in verts]
    bm.verts.ensure_lookup_table()
    # kutub: segitiga kipas; arah lilitan dipilih agar normal ke luar (diperiksa lagi di bawah)
    for j in range(NM):
        bm.faces.new((bv[0], bv[_ring(1, j + 1)], bv[_ring(1, j)]))
    for k in range(1, NU + NL):
        for j in range(NM):
            bm.faces.new((bv[_ring(k, j)], bv[_ring(k, j + 1)], bv[_ring(k + 1, j + 1)], bv[_ring(k + 1, j)]))
    bottom = {bv[_ring(NU + NL, j)] for j in range(NM)}

    # --- bukaan wajah ---
    o = m['oval']
    kill = []
    for f in bm.faces:
        c = f.calc_center_median()
        if c.y < cy - 0.3 * m['ry'] and _oval_q(c.x - cx, c.z, o) < 1.0:
            kill.append(f)
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    rim = [v for v in bm.verts if v.is_boundary and v not in bottom]
    for v in rim:
        rh = math.hypot(v.co.x - cx, v.co.y - cy)
        nx, nz = _snap_to_oval(v.co.x - cx, v.co.z, o)
        v.co.x = cx + nx
        v.co.z = nz
        v.co.y = cy - math.sqrt(max(rh * rh - nx * nx, 1e-8))

    # orientasi: normal menghadap ke luar dari pusat kepala/sumbu badan
    bm.normal_update()
    score = 0.0
    for f in bm.faces:
        c = f.calc_center_median()
        ref = Vector((cx, cy, min(c.z, zc)))
        score += f.normal.dot(c - ref)
    if score < 0:
        bmesh.ops.reverse_faces(bm, faces=list(bm.faces))

    # --- hem: lipatan tepi wajah (ke dalam) dan tepi bawah (ke dalam + naik) ---
    def hem(edges, push):
        res = bmesh.ops.extrude_edge_only(bm, edges=edges)
        for v in [g for g in res['geom'] if isinstance(g, bmesh.types.BMVert)]:
            push(v)

    def push_face(v):
        d = Vector((v.co.x - cx, v.co.y - cy, v.co.z - zc))
        d.normalize()
        v.co -= d * 0.011

    def push_bottom(v):
        d = Vector((v.co.x - cx, v.co.y - cy, 0.0))
        d.normalize()
        v.co -= d * 0.009
        v.co.z += 0.014

    rim_edges = [e for e in bm.edges if e.is_boundary and not (e.verts[0] in bottom and e.verts[1] in bottom)]
    bot_edges = [e for e in bm.edges if e.is_boundary and e.verts[0] in bottom and e.verts[1] in bottom]
    if rim_edges:
        hem(rim_edges, push_face)
    if bot_edges:
        hem(bot_edges, push_bottom)
    bm.normal_update()

    # anggaran segitiga
    tris = sum(len(f.verts) - 2 for f in bm.faces)
    if tris > TRI_BUDGET:
        bmesh.ops.triangulate(bm, faces=list(bm.faces))
        bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(3), verts=list(bm.verts), edges=list(bm.edges))

    me = bpy.data.meshes.new('hijab')
    bm.to_mesh(me)
    bm.free()
    me.uv_layers.new(name='UVMap')  # satu UV kosong (tanpa tekstur)
    for p in me.polygons:
        p.use_smooth = True
    me.materials.append(_material(color))

    ob = bpy.data.objects.new('hijab', me)
    coll = meshes[0].users_collection[0] if meshes[0].users_collection else bpy.context.scene.collection
    coll.objects.link(ob)

    # --- bobot ---
    names = [P + n for n in ('Head', 'Neck', 'Spine2', 'LeftShoulder', 'RightShoulder')]
    groups = {n: ob.vertex_groups.new(name=n) for n in names}
    zH = min(m['head_z'], m['z_chin']) + 0.015
    zN = m['neck_z']
    zM = 0.5 * (zH + zN)
    zT = zN - 0.045
    for v in me.vertices:
        z = v.co.z
        wh = float(_smooth((z - zM) / max(zH - zM, 1e-4)))
        wt = float(_smooth((zM - z) / max(zM - zT, 1e-4)))
        wn = max(0.0, 1.0 - wh - wt)
        dx, dy = v.co.x - cx, v.co.y - cy
        lat = (dx * dx) / max(dx * dx + dy * dy, 1e-9)        # sin²θ: 1 di samping
        wsh = wt * 0.45 * lat
        w = {names[0]: wh, names[1]: wn, names[2]: wt - wsh,
             names[3] if dx > 0 else names[4]: wsh}
        tot = sum(w.values())
        for n, val in w.items():
            if val > 1e-4:
                groups[n].add([v.index], val / tot, 'REPLACE')

    # transform & induk sama seperti mesh badan (dunia tetap)
    ref = meshes[0]
    ob.parent = armature
    ob.matrix_parent_inverse = ref.matrix_parent_inverse.copy()
    ob.matrix_basis = ref.matrix_basis.copy()
    bpy.context.view_layer.update()
    inv = ob.matrix_world.inverted()
    if inv != Matrix.Identity(4):
        me.transform(inv)
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = armature
    return ob


def build():
    """Uji pada .blend terbuka: pasang hijab ke armature pertama, cetak ringkasan."""
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    meshes = [o for o in bpy.data.objects if o.type == 'MESH' and o.parent == arm]
    ob = add_hijab(arm, meshes)
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    zs = [v.co.z for v in ob.data.vertices]
    return f'hijab: {tris} segitiga, {len(ob.data.vertices)} verteks, z {min(zs):.3f}..{max(zs):.3f}, mesh badan {len(meshes)}'
