"""
R29 Jalur A — perabot sekre buatan Blender untuk SEMUA preset (kartu docs/rencana/R29-sekre-blender-shader.md).
Headless, satu aset atau semua:
    "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" -b --python-expr
      "import runpy;print(runpy.run_path(r'<repo>\\assets-src\\blender\\unri\\sekre_r29.py')['build']('s30-daun-pintu'))"
    ... ['build']()            → semua aset di BUILDERS
    ... ['build']('x', png=1)  → juga pratinjau Workbench ke renders/r29a/blender/<stem>.png
Keluaran: public/models/unri/<stem>.glb + assets-src/blender/unri/<stem>.blend; ringkasan segitiga/ukuran/KB.

Konvensi (sama dengan sekre_assets.py): meter, origin tengah alas, DEPAN = +Y Blender (= −Z three.js). Di game
barang diputar y = hadap + π (perabot/bentuk.js placed), jadi hadap 0 → depan model menghadap ke dalam ruang.
Pintu & jendela dipasang dengan hadap π: sumbu X model = x ruang, +Y model = ke selasar (luar).

Beda dari sekre_assets.py:
- Warna per VERTEKS (atribut "Col", ranah sudut, sRGB) + material KELAS bersama "r29:<kelas>" (KELAS di bawah).
  Di game (src/interiors/sekre/perabot/blenderAset.js) semua barang R29 digabung per kelas → satu draw call per kelas.
- Tepi keras dibevel (1–4 mm), bayangan halus-per-sudut, AO dipanggang ke warna verteks (sinar BVH ke model itu
  sendiri + bidang lantai/dinding bila disebut) → Jalur B tidak perlu menumpuk AO layar pada barang ini.
- Noda pakai (kotor bawah, bekas tangan) lewat fungsi posisi → pengali warna.
"""
import math
import os
import random
import runpy

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
EXPORT = runpy.run_path(os.path.join(REPO, "assets-src", "blender", "export_glb.py"))
PI = math.pi
COL = "Col"

# kelas → (roughness, metallic, alpha). Nama material "r29:<kelas>" dibaca runtime (perabot/blenderAset.js):
# kain/kulit/kayu/plastik/besi/kaca dipetakan ke bahan bertekstur sekre, sisanya memakai material GLB ini.
KELAS = {
    "cat": (0.6, 0.0, 1.0),         # cat tembok/kusen doff, keramik ambang
    "cat-kilap": (0.3, 0.0, 1.0),   # cat duco mengilap (daun pintu)
    "logam": (0.35, 0.85, 1.0),     # aluminium/besi bersih
    "krom": (0.16, 1.0, 1.0),       # stainless/krom (gagang, engsel)
    "besi": (0.55, 0.45, 1.0),      # besi bercat (teralis, lemari)
    "kaca": (0.04, 0.0, 0.3),       # kaca bening
    "plastik": (0.45, 0.0, 1.0),
    "kain": (0.92, 0.0, 1.0),
    "kulit": (0.55, 0.0, 1.0),
    "kayu": (0.5, 0.0, 1.0),
    "karet": (0.85, 0.0, 1.0),
    "tl": (0.3, 0.0, 1.0),          # tabung TL → runtime memakai bahan sekre `tl` (emisif, dikendalikan lighting.js)
}

ST = {"coll": None, "rng": random.Random(29)}


# ---------------------------------------------------------------- dasar

def _socket(bsdf, *names):
    for n in names:
        s = bsdf.inputs.get(n)
        if s is not None:
            return s
    return None


def kelas(nama):
    """Material kelas bersama: warna dari atribut verteks "Col", roughness/metal dari KELAS."""
    full = f"r29:{nama}"
    m = bpy.data.materials.get(full)
    if m:
        return m
    rough, metal, alpha = KELAS[nama]
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = COL
    nt.links.new(vc.outputs[0], _socket(bsdf, "Base Color"))
    _socket(bsdf, "Roughness").default_value = rough
    _socket(bsdf, "Metallic").default_value = metal
    if alpha < 1.0:
        _socket(bsdf, "Alpha").default_value = alpha
        try:
            m.surface_render_method = "BLENDED"
        except (AttributeError, TypeError):
            m.blend_method = "BLEND"
    return m


def fresh(name):
    bpy.ops.wm.read_homefile(use_empty=True)
    coll = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(coll)
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children[coll.name]
    ST["coll"] = coll
    ST["rng"] = random.Random(29)
    return coll


def hexrgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def warnai(o, warna, var=0.0):
    """Isi atribut "Col" (sRGB) satu warna; var = sebaran kecerahan acak per objek (rasa buatan tangan)."""
    me = o.data
    attr = me.color_attributes.get(COL) or me.color_attributes.new(COL, "BYTE_COLOR", "CORNER")
    me.color_attributes.active_color = attr
    try:
        me.color_attributes.render_color_index = me.color_attributes.find(COL)
    except (AttributeError, TypeError):
        pass
    r, g, b = hexrgb(warna) if isinstance(warna, str) else warna
    if var:
        k = 1.0 + ST["rng"].uniform(-var, var)
        r, g, b = (min(1.0, c * k) for c in (r, g, b))
    attr.data.foreach_set("color_srgb", [r, g, b, 1.0] * len(attr.data))
    return o


def _obj(name, bm, kls, warna, loc=(0, 0, 0), rot=(0, 0, 0), var=0.0, parent=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    ST["coll"].objects.link(o)
    me.materials.append(kelas(kls))
    o["kelas"] = kls
    o.location = loc
    o.rotation_euler = rot
    if parent is not None:
        o.parent = parent
    return warnai(o, warna, var)


def bevel(o, w, seg=1, angle=35):
    if w <= 0:
        return o
    mod = o.modifiers.new("Bevel", "BEVEL")
    mod.width = w
    mod.segments = seg
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle)
    mod.use_clamp_overlap = True
    return o


def kotak(name, size, loc, kls, warna, rot=(0, 0, 0), bev=0.002, seg=1, var=0.0, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    return bevel(_obj(name, bm, kls, warna, loc, rot, var, parent), bev, seg)


def kotak_ab(name, a, b, kls, warna, bev=0.002, seg=1, var=0.0, parent=None):
    """Kotak dari dua sudut berlawanan a, b (x, y, z)."""
    size = tuple(abs(b[i] - a[i]) for i in range(3))
    loc = tuple((a[i] + b[i]) / 2 for i in range(3))
    return kotak(name, size, loc, kls, warna, bev=bev, seg=seg, var=var, parent=parent)


def silinder(name, r, h, loc, kls, warna, rot=(0, 0, 0), seg=16, r2=None, bev=0.0, bseg=1, var=0.0, caps=True, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    return bevel(_obj(name, bm, kls, warna, loc, rot, var, parent), bev, bseg)


def bola(name, r, loc, kls, warna, seg=12, ring=8, scale=(1, 1, 1), parent=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=ring, radius=r)
    bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
    return _obj(name, bm, kls, warna, loc, parent=parent)


def cincin(name, R, r, loc, kls, warna, rot=(0, 0, 0), seg=12, sseg=4, busur=2 * PI, parent=None):
    """Torus (atau busur torus bila busur < 2π) berpenampang sseg-gon; sumbu cincin = Z lokal."""
    bm = bmesh.new()
    full = busur >= 2 * PI - 1e-6
    n = seg if full else seg + 1
    rings = []
    for i in range(n):
        a = busur * i / seg
        c, s = math.cos(a), math.sin(a)
        ring = []
        for j in range(sseg):
            b = 2 * PI * j / sseg + PI / sseg
            rr = R + r * math.cos(b)
            ring.append(bm.verts.new((rr * c, rr * s, r * math.sin(b))))
        rings.append(ring)
    for i in range(n if full else n - 1):
        a, b2 = rings[i], rings[(i + 1) % n]
        for j in range(sseg):
            bm.faces.new((a[j], a[(j + 1) % sseg], b2[(j + 1) % sseg], b2[j]))
    if not full:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])
    return _obj(name, bm, kls, warna, loc, rot, parent=parent)


def putar(name, profil, loc, kls, warna, seg=24, rot=(0, 0, 0), parent=None, tutup=True):
    """Benda putar dari profil [(r, z), ...] (bawah → atas) mengelilingi sumbu Z lokal."""
    bm = bmesh.new()
    rings = []
    for (r, z) in profil:
        if r <= 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
            continue
        rings.append([bm.verts.new((r * math.cos(2 * PI * i / seg), r * math.sin(2 * PI * i / seg), z)) for i in range(seg)])
    for a, b in zip(rings, rings[1:]):
        if len(a) == 1 and len(b) == 1:
            continue
        if len(a) == 1:
            for i in range(seg):
                bm.faces.new((a[0], b[i], b[(i + 1) % seg]))
        elif len(b) == 1:
            for i in range(seg):
                bm.faces.new((a[i], b[0], a[(i + 1) % seg]))
        else:
            for i in range(seg):
                bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    if tutup:
        if len(rings[0]) > 1:
            bm.faces.new(rings[0][::-1])
        if len(rings[-1]) > 1:
            bm.faces.new(rings[-1])
    return _obj(name, bm, kls, warna, loc, rot, parent=parent)


def prisma(name, poly, tebal, loc, kls, warna, rot=(0, 0, 0), bev=0.0, seg=1, parent=None, var=0.0):
    """Poligon 2D [(x, y), ...] (bidang XY lokal) diekstrusi setebal `tebal` ke +Z lokal."""
    bm = bmesh.new()
    vs = [bm.verts.new((x, y, 0.0)) for (x, y) in poly]
    f = bm.faces.new(vs)
    if f.normal.z < 0:
        f.normal_flip()
    ext = bmesh.ops.extrude_face_region(bm, geom=[f])
    top = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(0, 0, tebal), verts=top)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bevel(_obj(name, bm, kls, warna, loc, rot, var, parent), bev, seg)


def tabung(name, titik, r, kls, warna, sisi=6, tutup=True, parent=None):
    """Pipa poligonal sepanjang titik [(x, y, z), ...] (sambungan dimiter sederhana)."""
    bm = bmesh.new()
    pts = [Vector(p) for p in titik]
    rings = []
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        up = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
        u = d.cross(up).normalized()
        v = d.cross(u).normalized()
        rings.append([bm.verts.new(p + (u * math.cos(2 * PI * j / sisi) + v * math.sin(2 * PI * j / sisi)) * r) for j in range(sisi)])
    for a, b in zip(rings, rings[1:]):
        for j in range(sisi):
            bm.faces.new((a[j], a[(j + 1) % sisi], b[(j + 1) % sisi], b[j]))
    if tutup:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _obj(name, bm, kls, warna, parent=parent)


def inset_muka(o, arah, tebal, dalam):
    """Inset muka objek yang normalnya searah `arah` (lokal) → panel timbul/cekung."""
    me = o.data
    bm = bmesh.new()
    bm.from_mesh(me)
    d = Vector(arah).normalized()
    faces = [f for f in bm.faces if f.normal.dot(d) > 0.99]
    bmesh.ops.inset_individual(bm, faces=faces, thickness=tebal, depth=dalam, use_even_offset=True)
    bm.to_mesh(me)
    bm.free()
    return o


def empty(name, loc=(0, 0, 0), rot=(0, 0, 0), parent=None):
    e = bpy.data.objects.new(name, None)
    ST["coll"].objects.link(e)
    e.location = loc
    e.rotation_euler = rot
    if parent is not None:
        e.parent = parent
    return e


# ---------------------------------------------------------------- penyelesaian: modifier, normal, AO, noda

def rect_occ(axis, val, a0, a1, b0, b1):
    """Bidang penghalang AO sejajar sumbu: axis 'x'|'y'|'z' = val, rentang dua sumbu lain (urut x, y, z)."""
    if axis == "z":
        return [(a0, b0, val), (a1, b0, val), (a1, b1, val), (a0, b1, val)]
    if axis == "y":
        return [(a0, val, b0), (a1, val, b0), (a1, val, b1), (a0, val, b1)]
    return [(val, a0, b0), (val, a1, b0), (val, a1, b1), (val, a0, b1)]


def _hemi(k):
    out = []
    for i in range(k):
        u = (i + 0.5) / k
        r = math.sqrt(u)
        phi = i * 2.399963
        out.append(Vector((r * math.cos(phi), r * math.sin(phi), math.sqrt(max(0.0, 1.0 - u)))))
    return out


def selesai(ao=None, noda=None, sudut=35):
    """
    Terapkan modifier & transform induk, normal halus-bersudut, AO → "Col", noda → "Col".
    ao = dict(jarak=0.25, kuat=0.6, k=32, occ=[quad, ...]); noda = fungsi(pos_dunia, normal) → pengali (≤ 1).
    """
    coll = ST["coll"]
    obs = [o for o in coll.objects if o.type == "MESH"]
    for o in obs:
        deps = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(o.evaluated_get(deps), preserve_all_data_layers=True, depsgraph=deps)
        mw = o.matrix_world.copy()
        old = o.data
        o.modifiers.clear()
        o.data = me
        bpy.data.meshes.remove(old)
        o.parent = None
        o.matrix_world = mw
    for o in obs:  # bekukan transform → mesh dunia (AO & ekspor sederhana)
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix.Identity(4)
        me = o.data
        try:
            me.shade_smooth()
            me.set_sharp_from_angle(angle=math.radians(sudut))
        except AttributeError:
            pass
        if me.color_attributes.get(COL) is None:
            warnai(o, "#ffffff")
    for e in [o for o in coll.objects if o.type == "EMPTY"]:
        bpy.data.objects.remove(e, do_unlink=True)
    if ao:
        _ao(obs, **ao)
    if noda:
        _noda(obs, noda)


def _ao(obs, jarak=0.25, kuat=0.6, k=32, occ=()):
    verts, polys = [], []
    for o in obs:
        if o.get("kelas") == "kaca":
            continue
        base = len(verts)
        verts.extend(v.co.copy() for v in o.data.vertices)
        polys.extend([base + i for i in p.vertices] for p in o.data.polygons)
    for q in occ:
        base = len(verts)
        verts.extend(Vector(p) for p in q)
        polys.append([base, base + 1, base + 2, base + 3])
    tree = BVHTree.FromPolygons(verts, polys, epsilon=0.0)
    dirs = _hemi(k)
    for o in obs:
        if o.get("kelas") == "kaca":
            continue
        me = o.data
        attr = me.color_attributes[COL]
        cols = [0.0] * (len(attr.data) * 4)
        attr.data.foreach_get("color", cols)
        cache = {}
        for p in me.polygons:
            n = p.normal.normalized()
            q = n.to_track_quat("Z", "Y")
            nk = (round(n.x, 2), round(n.y, 2), round(n.z, 2))
            for li in p.loop_indices:
                vi = me.loops[li].vertex_index
                key = (vi, nk)
                a = cache.get(key)
                if a is None:
                    pos = me.vertices[vi].co + n * 0.002 + (p.center - me.vertices[vi].co) * 0.02
                    occl = 0.0
                    for d in dirs:
                        hit = tree.ray_cast(pos, q @ d, jarak)
                        if hit[0] is not None:
                            occl += 1.0 - 0.5 * hit[3] / jarak
                    a = 1.0 - kuat * occl / len(dirs)
                    cache[key] = a
                cols[li * 4] *= a
                cols[li * 4 + 1] *= a
                cols[li * 4 + 2] *= a
        attr.data.foreach_set("color", cols)


def _noda(obs, fn):
    for o in obs:
        me = o.data
        attr = me.color_attributes[COL]
        cols = [0.0] * (len(attr.data) * 4)
        attr.data.foreach_get("color", cols)
        for p in me.polygons:
            for li in p.loop_indices:
                co = me.vertices[me.loops[li].vertex_index].co
                f = fn(co, p.normal, o.get("kelas"))
                if f != 1.0:
                    cols[li * 4] *= f
                    cols[li * 4 + 1] *= f
                    cols[li * 4 + 2] *= f
        attr.data.foreach_set("color", cols)


def smooth01(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- S30 pintu ganda (data.js DOOR: daun 0,85 × 2,2)

DAUN_W, DAUN_H, DAUN_T, DAUN_Z0 = 0.85, 2.18, 0.04, 0.008
NAVY, NAVY_PANEL, KUSEN = "#1f3768", "#1b3263", "#e3e4e6"
STAINLESS = "#c8ccd1"


def s30_daun_pintu():
    """
    Satu daun pintu (dipakai dua kali; daun kanan dicerminkan runtime). Engsel di origin, daun ke +X, tebal ke −Y
    (−Y = sisi ruang), alas lantai. Rangka stile-rail bervelk + 6 panel timbul (inset miring), engsel 3, gagang
    tarik stainless 60 cm di kedua muka, plat kunci + silinder. Noda: kaki pintu & sekitar gagang.
    """
    W, H, T, Z0 = DAUN_W, DAUN_H, DAUN_T, DAUN_Z0
    y0, y1 = -T, 0.0
    sx = [(0.0, 0.11), (W - 0.11, W), (0.405, 0.445)]
    for i, (a, b) in enumerate(sx):
        za, zb = (Z0, H) if i < 2 else (0.27, 2.06)
        kotak_ab(f"stile-{i}", (a, y0, za), (b, y1, zb), "cat-kilap", NAVY, bev=0.003)
    rails = [(Z0, 0.27), (0.787, 0.907), (1.423, 1.543), (2.06, H)]
    for i, (za, zb) in enumerate(rails):
        kotak_ab(f"rail-{i}", (0.11, y0, za), (W - 0.11, y1, zb), "cat-kilap", NAVY, bev=0.003)
    rows = [(0.27, 0.787), (0.907, 1.423), (1.543, 2.06)]
    for c, (xa, xb) in enumerate([(0.11, 0.405), (0.445, W - 0.11)]):
        for r, (za, zb) in enumerate(rows):
            p = kotak_ab(f"panel-{c}-{r}", (xa + 0.001, -T / 2 - 0.008, za + 0.001), (xb - 0.001, -T / 2 + 0.008, zb - 0.001),
                         "cat-kilap", NAVY_PANEL, bev=0.0)
            inset_muka(p, (0, -1, 0), 0.032, 0.006)
            inset_muka(p, (0, 1, 0), 0.032, 0.006)
    # engsel: buku silinder + kepala, di tepi engsel sisi ruang
    for k, z in enumerate((0.25, 1.1, 1.95)):
        silinder(f"engsel-{k}", 0.0085, 0.1, (0.0, -T - 0.004, z), "krom", STAINLESS, seg=12, bev=0.002)
        silinder(f"engsel-topi-{k}", 0.006, 0.012, (0.0, -T - 0.004, z + 0.056), "krom", STAINLESS, seg=10, r2=0.003)
        kotak(f"engsel-daun-{k}", (0.02, 0.004, 0.09), (0.012, -T - 0.001, z), "krom", STAINLESS, bev=0.0008)
    # gagang tarik + plat kunci di kedua muka (sisi ruang −Y, sisi selasar +Y)
    hx = W - 0.075
    for side, yf in (("dalam", y0), ("luar", y1)):
        sgn = -1 if side == "dalam" else 1
        yb = yf + sgn * 0.06
        silinder(f"gagang-{side}", 0.0125, 0.62, (hx, yb, 1.05), "krom", STAINLESS, seg=16, bev=0.006, bseg=3)
        for z in (0.82, 1.28):
            silinder(f"gagang-kaki-{side}-{z}", 0.009, 0.06, (hx, yf + sgn * 0.03, z), "krom", STAINLESS, rot=(PI / 2, 0, 0), seg=12)
            silinder(f"gagang-ros-{side}-{z}", 0.017, 0.004, (hx, yf + sgn * 0.002, z), "krom", STAINLESS, rot=(PI / 2, 0, 0), seg=16, bev=0.001)
        kotak(f"plat-kunci-{side}", (0.034, 0.004, 0.11), (hx, yf + sgn * 0.002, 0.64), "krom", STAINLESS, bev=0.0015, seg=2)
        silinder(f"silinder-kunci-{side}", 0.0105, 0.006, (hx, yf + sgn * 0.005, 0.665), "krom", "#d9b96a", rot=(PI / 2, 0, 0), seg=14)
        kotak(f"lubang-kunci-{side}", (0.003, 0.002, 0.012), (hx, yf + sgn * 0.0085, 0.665), "logam", "#1a1a1a", bev=0.0)
    kotak("putaran-kunci", (0.01, 0.012, 0.026), (hx, y0 - 0.01, 0.6), "krom", STAINLESS, bev=0.002, seg=2)

    def noda(co, n, kls):
        if kls != "cat-kilap":
            return 1.0
        f = 1.0 - 0.22 * (1.0 - smooth01(0.0, 0.32, co.z))  # kaki pintu: debu & tendangan
        d = math.hypot(co.x - hx, (co.z - 1.05) * 0.5)
        f *= 1.0 - 0.12 * (1.0 - smooth01(0.03, 0.18, d))  # bekas tangan sekitar gagang
        return f
    selesai(ao=dict(jarak=0.05, kuat=0.55), noda=noda)
    return "R29_S30_DaunPintu"


def s30_kusen_pintu():
    """Kusen bukaan pintu (x ±0,85, tinggi 2,2, dinding y 0..0,15): lapis kusen di reveal, lis bervelk dua sisi
    dengan blok alas, ambang batu. Origin = tengah bukaan di muka dinding sisi ruang (z ruang −3)."""
    X, HH, WT = 0.85, 2.2, 0.15
    for s in (-1, 1):
        kotak_ab(f"lapis-{s}", (s * X, -0.0005, 0.0), (s * (X - 0.03), WT + 0.01, HH - 0.03), "cat", KUSEN, bev=0.002)
    kotak_ab("lapis-atas", (-X, -0.0005, HH - 0.03), (X, WT + 0.01, HH), "cat", KUSEN, bev=0.002)
    for side, (ya, yb) in (("dalam", (-0.016, 0.0)), ("luar", (WT, WT + 0.016))):
        for s in (-1, 1):
            kotak_ab(f"lis-{side}-{s}", (s * X, ya, 0.0), (s * (X + 0.08), yb, HH), "cat", KUSEN, bev=0.004, seg=2)
            yy = (ya - 0.004, yb) if side == "dalam" else (ya, yb + 0.004)
            kotak_ab(f"lis-alas-{side}-{s}", (s * (X - 0.002), yy[0], 0.0), (s * (X + 0.084), yy[1], 0.13), "cat", "#d8d9db", bev=0.003, seg=2)
        kotak_ab(f"lis-atas-{side}", (-X - 0.08, ya, HH), (X + 0.08, yb, HH + 0.08), "cat", KUSEN, bev=0.004, seg=2)
    kotak_ab("ambang", (-X, 0.0, -0.02), (X, WT + 0.02, 0.006), "cat", "#bdbab3", bev=0.003, seg=2)
    occ = [
        rect_occ("y", 0.0, -2.0, -X - 0.08, -0.1, 3.0), rect_occ("y", 0.0, X + 0.08, 2.0, -0.1, 3.0),
        rect_occ("y", 0.0, -2.0, 2.0, HH + 0.08, 3.0),
        rect_occ("y", WT, -2.0, -X - 0.08, -0.1, 3.0), rect_occ("y", WT, X + 0.08, 2.0, -0.1, 3.0),
        rect_occ("z", 0.0, -2.0, 2.0, -2.0, 0.0), rect_occ("z", -0.02, -2.0, 2.0, WT, 2.0),
    ]
    selesai(ao=dict(jarak=0.12, kuat=0.5, occ=occ))
    return "R29_S30_KusenPintu"


# ---------------------------------------------------------------- S29 jendela nako + teralis (data.js WINDOWS 1,4 × 1,5)

ALU = "#c3c7cc"


def s29_jendela_nako():
    """
    Satu jendela (dipakai dua kali). Origin = tengah bawah bukaan (ambang, y ruang 0,8) di muka dinding sisi ruang;
    +Y = ke selasar. Kusen aluminium berprofil bertingkat + tiang tengah, dua unit nako (10 bilah kaca miring 26°,
    klip tiap ujung, tuas), ambang keramik dalam, meja jendela luar, teralis besi: rangka plat, 12 jeruji, dua
    plat datar, cincin di pita tengah & pita atas.
    """
    W, H, WT = 1.4, 1.5, 0.15
    hw = W / 2
    # kusen aluminium: bagian luar (lebar 4,5 cm) + bagian dalam (4 cm) → profil bertingkat
    for s in (-1, 1):
        kotak_ab(f"kusen-tegak-{s}", (s * hw, 0.07, 0.0), (s * (hw - 0.045), 0.125, H), "logam", ALU, bev=0.0015)
        kotak_ab(f"kusen-tegak-d-{s}", (s * hw, 0.025, 0.0), (s * (hw - 0.038), 0.07, H), "logam", ALU, bev=0.0015)
    for nm, (za, zb) in (("bawah", (0.0, 0.045)), ("atas", (H - 0.045, H))):
        kotak_ab(f"kusen-{nm}", (-hw, 0.07, za), (hw, 0.125, zb), "logam", ALU, bev=0.0015)
        kotak_ab(f"kusen-{nm}-d", (-hw, 0.025, za + (0.007 if nm == "bawah" else 0)), (hw, 0.07, zb - (0.007 if nm == "atas" else 0)),
                 "logam", ALU, bev=0.0015)
    kotak_ab("tiang-tengah", (-0.022, 0.03, 0.045), (0.022, 0.12, H - 0.045), "logam", ALU, bev=0.0015)
    # dua unit nako
    tilt = -0.45  # tepi sisi ruang naik, tepi luar turun (air hujan jatuh ke luar)
    yc = 0.075
    n = 10
    for u, (xa, xb) in enumerate(((-hw + 0.045, -0.022), (0.022, hw - 0.045))):
        for s, x in ((-1, xa + 0.008), (1, xb - 0.008)):
            kotak_ab(f"rel-{u}-{s}", (x - 0.008, yc - 0.012, 0.045), (x + 0.008, yc + 0.012, H - 0.045), "logam", "#b4b8bd", bev=0.001)
        for i in range(n):
            z = 0.115 + i * (H - 0.23) / (n - 1)
            kotak(f"bilah-{u}-{i}", (xb - xa - 0.03, 0.152, 0.005), ((xa + xb) / 2, yc, z), "kaca", "#d5ecef", rot=(tilt, 0, 0), bev=0.0)
            for s, x in ((-1, xa + 0.012), (1, xb - 0.012)):
                kotak(f"klip-{u}-{i}-{s}", (0.014, 0.05, 0.012), (x, yc, z), "logam", "#aeb2b7", rot=(tilt, 0, 0), bev=0.0)
        lx = xb - 0.03
        kotak(f"tuas-{u}", (0.012, 0.012, 0.13), (lx, yc - 0.03, 0.62), "logam", "#8d9196", rot=(0.5, 0, 0), bev=0.002, seg=2)
        bola(f"tuas-kenop-{u}", 0.011, (lx, yc - 0.06, 0.565), "plastik", "#2b2b2b", seg=10, ring=6)
    # ambang dalam (keramik) & meja jendela luar
    kotak_ab("ambang-dalam", (-hw - 0.06, -0.1, -0.025), (hw + 0.06, 0.025, 0.005), "cat", "#e6e2d9", bev=0.003, seg=2)
    meja = kotak_ab("ambang-luar", (-hw - 0.08, 0.125, -0.055), (hw + 0.08, 0.205, 0.0), "cat", "#cfcac0", bev=0.004, seg=2)
    meja.rotation_euler = (-0.08, 0, 0)
    # teralis besi di muka luar dinding
    TY = WT + 0.012
    IRON = "#22262a"
    fx, fz0, fz1 = hw + 0.02, -0.03, H + 0.03
    for s in (-1, 1):
        kotak_ab(f"teralis-rangka-{s}", (s * fx, TY - 0.005, fz0), (s * (fx - 0.025), TY + 0.005, fz1), "besi", IRON, bev=0.0015)
    for nm, z in (("bawah", fz0), ("atas", fz1 - 0.025)):
        kotak_ab(f"teralis-rangka-{nm}", (-fx, TY - 0.005, z), (fx, TY + 0.005, z + 0.025), "besi", IRON, bev=0.0015)
    bars = 12
    xs = [-(fx - 0.075) + i * (2 * (fx - 0.075)) / (bars - 1) for i in range(bars)]
    for i, x in enumerate(xs):
        kotak(f"teralis-jeruji-{i}", (0.012, 0.012, fz1 - fz0 - 0.05), (x, TY, (fz0 + fz1) / 2), "besi", IRON, bev=0.0)
    for z in (0.5, 1.0, 1.28):
        kotak_ab(f"teralis-plat-{z}", (-fx + 0.02, TY - 0.004, z - 0.0125), (fx - 0.02, TY + 0.004, z + 0.0125), "besi", IRON, bev=0.0012)
    step = xs[1] - xs[0]
    R = step / 2 - 0.0105  # cincin menyentuh jeruji (dilas)
    for i in range(bars - 1):
        xm = (xs[i] + xs[i + 1]) / 2
        cincin(f"teralis-cincin-{i}", R, 0.006, (xm, TY, 0.75), "besi", IRON, rot=(PI / 2, 0, 0), seg=12, sseg=4)
        cincin(f"teralis-busur-{i}", R, 0.005, (xm, TY, 1.28 + 0.0125), "besi", IRON, rot=(PI / 2, 0, 0), seg=6, sseg=4, busur=PI)
        cincin(f"teralis-busur-b-{i}", R, 0.005, (xm, TY, -0.005), "besi", IRON, rot=(PI / 2, 0, 0), seg=6, sseg=4, busur=PI)
    occ = [
        rect_occ("x", -hw, 0.0, WT, 0.0, H), rect_occ("x", hw, 0.0, WT, 0.0, H),
        rect_occ("z", 0.0, -hw, hw, 0.0, WT), rect_occ("z", H, -hw, hw, 0.0, WT),
    ]
    for yy in (0.0, WT):  # muka dinding dalam & luar di sekeliling bukaan
        occ += [rect_occ("y", yy, -2.0, -hw, -1.0, 2.5), rect_occ("y", yy, hw, 2.0, -1.0, 2.5),
                rect_occ("y", yy, -hw, hw, -1.0, 0.0), rect_occ("y", yy, -hw, hw, H, 2.5)]
    selesai(ao=dict(jarak=0.1, kuat=0.5, occ=occ))
    return "R29_S29_JendelaNako"


# ---------------------------------------------------------------- sofa kulit tan + helm, proyektor (foto 3, 4, 9)

TAN, TAN_GELAP, TAN_JAHIT = "#c47a3c", "#a65e29", "#7a4219"


def _pipa_persegi(name, x0, x1, y0, y1, z, r, warna, parent=None, ch=0.03, bidang="xy"):
    """Lis jahitan (piping) keliling persegi bersudut tumpul pada bidang xy (z tetap) atau xz (y tetap = z)."""
    pts2 = [(x0 + ch, y0), (x1 - ch, y0), (x1, y0 + ch), (x1, y1 - ch), (x1 - ch, y1), (x0 + ch, y1), (x0, y1 - ch), (x0, y0 + ch), (x0 + ch, y0)]
    pts = [(a, b, z) for a, b in pts2] if bidang == "xy" else [(a, z, b) for a, b in pts2]
    return tabung(name, pts, r, "kulit", warna, sisi=5, tutup=False, parent=parent)


def _helm(name, loc, rot, warna):
    """Helm setengah muka: cangkang putar (lonjong ke depan), lis tepi, pelindung mata gelap."""
    e = empty(name, loc, rot)
    prof = [(0.118, 0.0), (0.128, 0.035), (0.126, 0.09), (0.106, 0.15), (0.068, 0.192), (0.0, 0.206)]
    o = putar(f"{name}-cangkang", prof, (0, 0, 0), "cat-kilap", warna, seg=18, parent=e)
    o.scale = (1.0, 1.16, 1.0)
    c = cincin(f"{name}-tepi", 0.121, 0.009, (0, 0, 0.004), "cat-kilap", "#141414", seg=18, sseg=4, parent=e)
    c.scale = (1.0, 1.16, 1.0)
    v = cincin(f"{name}-visor", 0.13, 0.012, (0, 0.0, 0.1), "cat-kilap", "#2a3140", rot=(0, 0, PI / 2 - 0.9), seg=8, sseg=4, busur=1.8, parent=e)
    v.scale = (1.0, 1.16, 1.6)
    return e


def sofa_kulit():
    """
    Sofa 3 dudukan kulit sintetis tan (foto: modul berjajar, lengan tebal bergulung, alas gelap). 2,2 × 0,9 m, depan +Y
    (di ruang menghadap +x, SOLIDS 'sofa'). Bantal dudukan & sandaran membulat (bevel besar + puncak inset), lis jahitan,
    lengan gulung dengan lis spiral depan, rangka sandaran, alas kayu gelap; 2 helm di dudukan (foto). AO + lantai + dinding.
    """
    L, D = 2.2, 0.88
    hx, hy = L / 2, D / 2
    AW = 0.22
    xi = hx - AW
    kotak_ab("alas", (-hx + 0.04, -hy + 0.03, 0.0), (hx - 0.04, hy - 0.05, 0.08), "kayu", "#2e2119", bev=0.004)
    kotak_ab("dek-dudukan", (-xi, -hy + 0.12, 0.08), (xi, hy - 0.01, 0.3), "kulit", TAN_GELAP, bev=0.02, seg=2)
    kotak_ab("rangka-sandaran", (-xi, -hy, 0.08), (xi, -hy + 0.1, 0.84), "kulit", TAN_GELAP, bev=0.035, seg=3)
    n = 3
    w = 2 * xi / n
    for i in range(n):
        x0 = -xi + i * w + 0.004
        x1 = x0 + w - 0.008
        cx = (x0 + x1) / 2
        dud = kotak_ab(f"bantal-duduk-{i}", (x0, -hy + 0.14, 0.3), (x1, hy, 0.47), "kulit", TAN, bev=0.045, seg=3, var=0.03)
        inset_muka(dud, (0, 0, 1), 0.07, 0.014)
        # lis jahitan di "khatulistiwa" tepi membulat (≈ 0,29 × lebar bevel dari sudut)
        _pipa_persegi(f"jahit-duduk-{i}", x0 + 0.013, x1 - 0.013, -hy + 0.153, hy - 0.013, 0.457, 0.005, TAN_JAHIT, ch=0.035)
        sand = kotak(f"bantal-sandar-{i}", (w - 0.008, 0.21, 0.46), (cx, -hy + 0.21, 0.65), "kulit", TAN, rot=(-0.13, 0, 0), bev=0.05, seg=3, var=0.03)
        inset_muka(sand, (0, 1, 0), 0.07, 0.014)
        _pipa_persegi(f"jahit-sandar-{i}", -(w - 0.008) / 2 + 0.015, (w - 0.008) / 2 - 0.015, -0.215, 0.215, 0.09, 0.005, TAN_JAHIT,
                      parent=sand, ch=0.04, bidang="xz")
    for s in (-1, 1):
        xa, xb = s * xi, s * (hx - 0.02)
        kotak_ab(f"lengan-{s}", (xa, -hy, 0.08), (xb, hy - 0.02, 0.6), "kulit", TAN_GELAP, bev=0.025, seg=2)
        xc = s * (xi + AW / 2 - 0.005)
        silinder(f"lengan-gulung-{s}", 0.118, D - 0.02, (xc, -0.01, 0.6), "kulit", TAN, rot=(PI / 2, 0, 0), seg=22, bev=0.025, bseg=2)
        cincin(f"lengan-lis-{s}", 0.1, 0.007, (xc, hy - 0.022, 0.6), "kulit", TAN_JAHIT, rot=(PI / 2, 0, 0), seg=22, sseg=4)
        kotak_ab(f"lengan-muka-{s}", (xa + s * 0.012, hy - 0.024, 0.1), (xb - s * 0.012, hy - 0.016, 0.52), "kulit", TAN, bev=0.008, seg=2)
    _helm("helm-a", (-0.3, 0.1, 0.462), (0, 0, 0.5), "#1b1b1f")
    _helm("helm-b", (0.12, -0.08, 0.5), (0.0, -1.2, 1.9), "#7a1d1d")
    floor_wall = [rect_occ("z", 0.0, -2.0, 2.0, -1.0, 1.5), rect_occ("y", -hy - 0.005, -2.0, 2.0, 0.0, 2.0)]

    def noda(co, n, kls):
        if kls != "kulit":
            return 1.0
        if n.z > 0.7 and co.z > 0.44:  # dudukan yang sering diduduki sedikit lebih terang (kulit aus)
            return 1.06
        return 1.0
    selesai(ao=dict(jarak=0.2, kuat=0.6, occ=floor_wall), noda=noda)
    return "R29_SofaKulit"


def proyektor():
    """Proyektor kecil putih krem di atas boks (foto 2–4), lensa ke depan (+Y): badan membulat, panel tombol, lensa
    bercincin, kisi ventilasi, kaki penyetel depan lebih tinggi (badan sedikit mendongak)."""
    e = empty("badan-induk", (0, 0, 0.0), (0.035, 0, 0))
    CREM = "#ece8de"
    kotak("badan", (0.27, 0.205, 0.085), (0, 0, 0.056), "plastik", CREM, bev=0.016, seg=3, parent=e)
    kotak("panel-atas", (0.12, 0.07, 0.004), (-0.055, -0.04, 0.0985), "plastik", "#d5d0c4", bev=0.0015, parent=e)
    for i, x in enumerate((-0.09, -0.07, -0.05, -0.03)):
        kotak(f"tombol-{i}", (0.012, 0.012, 0.005), (x, -0.035, 0.1015), "plastik", "#9a968c", bev=0.002, parent=e)
    bola("led", 0.0035, (-0.105, -0.06, 0.1), "cat-kilap", "#2f7fe0", seg=8, ring=5, parent=e)
    silinder("lensa-tabung", 0.036, 0.03, (0.06, 0.112, 0.056), "plastik", "#2b2b30", rot=(PI / 2, 0, 0), seg=20, bev=0.004, parent=e)
    cincin("lensa-cincin", 0.031, 0.004, (0.06, 0.128, 0.056), "logam", "#a9adb2", rot=(PI / 2, 0, 0), seg=20, sseg=4, parent=e)
    silinder("lensa-kaca", 0.026, 0.004, (0.06, 0.127, 0.056), "cat-kilap", "#1d2a3e", rot=(PI / 2, 0, 0), seg=20, parent=e)
    for k in range(6):
        kotak(f"kisi-depan-{k}", (0.006, 0.004, 0.045), (-0.1 + k * 0.014, 0.1025, 0.056), "plastik", "#4a4a4e", bev=0.0, parent=e)
    for k in range(8):
        kotak(f"kisi-sisi-{k}", (0.004, 0.006, 0.04), (0.1355, -0.07 + k * 0.016, 0.056), "plastik", "#4a4a4e", bev=0.0, parent=e)
    silinder("kaki-depan", 0.009, 0.022, (0.0, 0.08, 0.011), "plastik", "#26262a", seg=10, parent=e)
    for x in (-0.1, 0.1):
        silinder(f"kaki-belakang-{x}", 0.009, 0.012, (x, -0.08, 0.006), "plastik", "#26262a", seg=10)
    tabung("kabel", [(-0.06, -0.103, 0.04), (-0.06, -0.14, 0.035), (-0.05, -0.2, 0.01), (-0.02, -0.26, 0.005)], 0.004, "plastik", "#1a1a1a", sisi=5)
    selesai(ao=dict(jarak=0.08, kuat=0.5, occ=[rect_occ("z", 0.0, -0.5, 0.5, -0.5, 0.5)]))
    return "R29_Proyektor"


# ---------------------------------------------------------------- S09 lemari arsip besi + S10 map ordner

BESI_LEMARI, BESI_GELAP = "#8c949b", "#4a5056"


def _gagang_tuas(name, x, y, z, s=1):
    """Gagang tuas pintu lemari (krom): pangkal bundar + tuas mendatar ke arah s."""
    silinder(f"{name}-ros", 0.016, 0.008, (x, y + 0.004, z), "krom", STAINLESS, rot=(PI / 2, 0, 0), seg=16, bev=0.002)
    kotak(f"{name}-tuas", (0.075, 0.012, 0.016), (x + s * 0.03, y + 0.017, z), "krom", STAINLESS, bev=0.004, seg=2)
    silinder(f"{name}-kunci", 0.009, 0.006, (x, y + 0.003, z + 0.06), "krom", "#d9b96a", rot=(PI / 2, 0, 0), seg=12)
    kotak(f"{name}-lubang", (0.002, 0.002, 0.009), (x, y + 0.0065, z + 0.06), "logam", "#1a1a1a", bev=0.0)


def s09_lemari_arsip():
    """
    Lemari arsip besi 0,9 × 0,45 × 1,8 (ASET.S09), depan +Y. Atas: rak ordner (puncak rak 0,968 & 1,358 = ordnerSlots)
    di balik dua pintu kaca geser berbingkai aluminium + rel; tengah: dua laci dengan tarikan krom & tempat label; bawah:
    dua pintu ayun berpanel tekan, kisi ventilasi, gagang tuas + kunci, engsel pen; plint gelap, plakat merek.
    """
    W, D, H = 0.9, 0.45, 1.8
    hw, hd = W / 2, D / 2
    for s in (-1, 1):
        kotak_ab(f"sisi-{s}", (s * hw, -hd, 0.06), (s * (hw - 0.012), hd, H - 0.015), "besi", BESI_LEMARI, bev=0.002)
    kotak_ab("atap", (-hw, -hd, H - 0.015), (hw, hd, H), "besi", BESI_LEMARI, bev=0.003, seg=2)
    kotak_ab("punggung", (-hw + 0.012, -hd, 0.06), (hw - 0.012, -hd + 0.01, H - 0.015), "besi", BESI_LEMARI, bev=0.0)
    kotak_ab("plint", (-hw + 0.01, -hd + 0.01, 0.0), (hw - 0.01, hd - 0.03, 0.06), "besi", BESI_GELAP, bev=0.003)
    kotak_ab("dasar", (-hw + 0.012, -hd + 0.01, 0.06), (hw - 0.012, hd - 0.004, 0.075), "besi", BESI_LEMARI, bev=0.001)
    for k, top in enumerate((0.968, 1.358)):  # rak plat lipat dengan bibir depan
        kotak_ab(f"rak-{k}", (-hw + 0.012, -hd + 0.01, top - 0.012), (hw - 0.012, hd - 0.03, top), "besi", BESI_LEMARI, bev=0.0015)
        kotak_ab(f"rak-bibir-{k}", (-hw + 0.012, hd - 0.034, top - 0.03), (hw - 0.012, hd - 0.03, top), "besi", BESI_LEMARI, bev=0.001)
    # pintu kaca geser (dua rel)
    for s, dy in ((-1, 0.0), (1, 0.02)):
        x = s * 0.2225
        y = hd - 0.012 - dy
        for xx in (x - 0.2075, x + 0.2075):
            kotak(f"bingkai-tegak-{s}-{xx:.3f}", (0.022, 0.016, 0.79), (xx, y, 1.37), "logam", "#c9cdd1", bev=0.002, seg=2)
        for zz in (0.985, 1.755):
            kotak(f"bingkai-datar-{s}-{zz}", (0.437, 0.016, 0.022), (x, y, zz), "logam", "#c9cdd1", bev=0.002, seg=2)
        kotak(f"kaca-{s}", (0.395, 0.004, 0.748), (x, y, 1.37), "kaca", "#dfeef2", bev=0.0)
        kotak(f"tarikan-geser-{s}", (0.014, 0.008, 0.11), (x - s * 0.18, y + 0.011, 1.37), "plastik", "#26292c", bev=0.003, seg=2)
    for zz, nm in ((0.97, "bawah"), (1.768, "atas")):
        kotak(f"rel-{nm}", (W - 0.026, 0.046, 0.01), (0, hd - 0.024, zz), "logam", "#b7bbc0", bev=0.001)
    # dua laci
    for s in (-1, 1):
        x = s * 0.2225
        kotak(f"laci-{s}", (0.43, 0.016, 0.15), (x, hd - 0.008, 0.87), "besi", "#959da4", bev=0.003, seg=2)
        kotak(f"laci-tarikan-{s}", (0.12, 0.022, 0.016), (x, hd + 0.011, 0.84), "krom", STAINLESS, bev=0.005, seg=2)
        kotak(f"laci-label-{s}", (0.07, 0.003, 0.032), (x, hd + 0.0015, 0.9), "krom", STAINLESS, bev=0.001)
        kotak(f"laci-kartu-{s}", (0.06, 0.002, 0.024), (x, hd + 0.0028, 0.9), "cat", "#f4f1e8", bev=0.0)
    # dua pintu ayun bawah
    for s in (-1, 1):
        x = s * 0.2225
        p = kotak(f"pintu-{s}", (0.43, 0.016, 0.69), (x, hd - 0.008, 0.435), "besi", BESI_LEMARI, bev=0.003, seg=2)
        inset_muka(p, (0, 1, 0), 0.045, -0.004)
        for k in range(7):
            kotak(f"kisi-{s}-{k}", (0.2, 0.004, 0.007), (x, hd + 0.0005, 0.71 - k * 0.016), "besi", "#2e3338", bev=0.0)
        for zz in (0.14, 0.73):
            silinder(f"engsel-{s}-{zz}", 0.006, 0.04, (s * (hw - 0.006), hd + 0.004, zz), "krom", STAINLESS, seg=10)
    _gagang_tuas("gagang-kanan", 0.035, hd, 0.5, s=1)
    _gagang_tuas("gagang-kiri", -0.035, hd, 0.5, s=-1)
    kotak("plakat", (0.085, 0.002, 0.026), (0, hd + 0.001, 1.79 - 0.03), "krom", "#c8a65a", bev=0.0008)
    occ = [rect_occ("z", 0.0, -2.0, 2.0, -1.0, 2.0), rect_occ("y", -hd - 0.01, -2.0, 2.0, 0.0, 2.5)]

    def noda(co, n, kls):
        if kls != "besi":
            return 1.0
        f = 1.0 - 0.15 * (1.0 - smooth01(0.0, 0.25, co.z))  # debu & goresan kaki
        d = math.hypot(co.x, (co.z - 0.5) * 0.7)
        return f * (1.0 - 0.1 * (1.0 - smooth01(0.03, 0.14, d)))  # bekas tangan sekitar gagang
    selesai(ao=dict(jarak=0.18, kuat=0.6, occ=occ), noda=noda)
    return "R29_S09_LemariArsip"


def s10_map_ordner():
    """
    Satu map ordner 0,08 × 0,3 × 0,32 (ASET.S10), punggung menghadap +Y (= −Z three, tepat di z −0,15 seperti kotak
    lama: label atlas boards.js tetap pas). Sampul & punggung kelas plastik PUTIH → diwarnai runtime per barang
    (BLENDER_ASET.ordner.tint); kertas, lubang jari bercincin krom, pelindung tepi bawah tidak diwarnai.
    """
    T = 0.0025
    kotak_ab("punggung", (-0.04, 0.15 - T, 0.0), (0.04, 0.15, 0.32), "plastik", "#ffffff", bev=0.0012)
    for s in (-1, 1):
        kotak_ab(f"sampul-{s}", (s * 0.04, -0.15, 0.0), (s * (0.04 - T), 0.15, 0.32), "plastik", "#ffffff", bev=0.001)
    kotak_ab("kertas", (-0.034, -0.143, 0.008), (0.034, 0.146, 0.304), "cat", "#efebe0", bev=0.001)
    for k in range(5):  # garis tumpukan kertas di tepi atas
        kotak_ab(f"kertas-garis-{k}", (-0.034 + k * 0.014, -0.143, 0.3045), (-0.033 + k * 0.014, 0.146, 0.305), "cat", "#cfcabd", bev=0.0)
    cincin("lubang-cincin", 0.0145, 0.0022, (0, 0.1502, 0.07), "krom", STAINLESS, rot=(PI / 2, 0, 0), seg=14, sseg=4)
    silinder("lubang-gelap", 0.0135, 0.001, (0, 0.1503, 0.07), "cat", "#141414", rot=(PI / 2, 0, 0), seg=14)
    kotak_ab("pelindung-bawah", (-0.041, -0.15, 0.0), (0.041, 0.151, 0.005), "krom", "#9ea4aa", bev=0.0)
    selesai(ao=dict(jarak=0.03, kuat=0.4))
    return "R29_S10_MapOrdner"


# ---------------------------------------------------------------- S22 matras busa alfabet, umbai permadani, S23 bantal duduk

PAL_KARPET = ["#e85d75", "#f4a261", "#2a9d8f", "#4a90d9", "#e9c46a", "#9b6bd1", "#6cc24a", "#ef8354"]  # = drawKarpet (room.js)


def teks(name, body, size, loc, kls, warna, tebal=0.006, offset=0.0, rot=(0, 0, 0)):
    """Huruf pejal (font bawaan Blender) di bidang XY lokal, tebal ke ±Z, rata tengah; jadi mesh biasa."""
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = body
    cu.size = size
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.extrude = tebal / 2
    cu.offset = offset
    cu.resolution_u = 3
    fo = bpy.data.objects.new(name + "-font", cu)
    ST["coll"].objects.link(fo)
    deps = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(fo.evaluated_get(deps))
    bpy.data.objects.remove(fo, do_unlink=True)
    bm = bmesh.new()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    return _obj(name, bm, kls, warna, loc, rot)


def _sambungan(p0, p1, pola, w=0.085, d=0.032):
    """Titik di antara p0 → p1 (tanpa ujung) dengan lidah ekor-burung pada pecahan t (tanda ± = arah normal kiri)."""
    (x0, y0), (x1, y1) = p0, p1
    L = math.hypot(x1 - x0, y1 - y0)
    ux, uy = (x1 - x0) / L, (y1 - y0) / L
    nx, ny = -uy, ux
    pts = []
    for t, s in pola:
        c = t * L
        for (a, h) in ((-w / 2, 0.0), (-w * 0.3, 0.45), (-w * 0.55, 1.0), (w * 0.55, 1.0), (w * 0.3, 0.45), (w / 2, 0.0)):
            pts.append((x0 + ux * (c + a) + nx * s * d * h, y0 + uy * (c + a) + ny * s * d * h))
    return pts


def s22_matras_busa():
    """
    Matras busa alfabet 3 × 4 ubin 60 cm (foto 4, 6; warna & huruf = drawKarpet): ubin tebal 9,5 mm bertepi miring,
    sambungan puzzle ekor-burung di setiap batas dalam (dua lidah, arah berselang), tepi luar lurus, huruf A–L pejal
    berwarna kontras (bisa dicopot seperti aslinya). Origin = tengah; dipasang hadap π → X = x ruang, +Y = −z ruang.
    """
    S, C, R, T = 0.6, 3, 4, 0.0095
    x0s = [-S * C / 2 + S * i for i in range(C + 1)]
    ys = [S * R / 2 - S * j for j in range(R + 1)]  # baris 0 di +Y (= −z ruang, sisi pintu, seperti kanvas)
    pola_v = {(i, j): [(0.3, 1 if (i + j) % 2 else -1), (0.7, -1 if (i + j) % 2 else 1)] for i in range(1, C) for j in range(R)}
    pola_h = {(i, j): [(0.3, -1 if (i + j) % 2 else 1), (0.7, 1 if (i + j) % 2 else -1)] for i in range(C) for j in range(1, R)}
    for j in range(R):
        for i in range(C):
            k = j * C + i
            xa, xb, ya, yb = x0s[i], x0s[i + 1], ys[j + 1], ys[j]
            poly = [(xa, ya)]  # keliling berlawanan jarum jam: bawah, kanan, atas, kiri
            if j + 1 < R:
                poly += _sambungan((x0s[i], ys[j + 1]), (x0s[i + 1], ys[j + 1]), pola_h[(i, j + 1)])
            poly.append((xb, ya))
            if i + 1 < C:
                poly += _sambungan((x0s[i + 1], ys[j + 1]), (x0s[i + 1], ys[j]), pola_v[(i + 1, j)])
            poly.append((xb, yb))
            if j > 0:
                poly += list(reversed(_sambungan((x0s[i], ys[j]), (x0s[i + 1], ys[j]), pola_h[(i, j)])))
            poly.append((xa, yb))
            if i > 0:
                poly += list(reversed(_sambungan((x0s[i], ys[j + 1]), (x0s[i], ys[j]), pola_v[(i, j)])))
            warna = PAL_KARPET[(k * 3 + j) % len(PAL_KARPET)]
            u = prisma(f"ubin-{k}", poly, T, (0, 0, 0), "plastik", warna, var=0.03)
            inset_muka(u, (0, 0, 1), 0.004, -0.0018)
            cx, cy = (xa + xb) / 2, (ya + yb) / 2
            teks(f"huruf-{k}", "ABCDEFGHIJKL"[k], 0.36, (cx, cy, T - 0.0026), "plastik",
                 PAL_KARPET[(k * 3 + j + 4) % len(PAL_KARPET)], tebal=0.006, offset=0.006)

    def noda(co, n, kls):
        d = math.hypot(co.x + 0.1, co.y - 0.2)  # jalur duduk tengah sedikit kusam
        return 1.0 - 0.07 * (1.0 - smooth01(0.2, 0.9, d))
    selesai(ao=dict(jarak=0.03, kuat=0.5, occ=[rect_occ("z", 0.0, -2.0, 2.0, -2.0, 2.0)]), noda=noda, sudut=20)
    return "R29_S22_MatrasBusa"


def umbai_permadani():
    """Umbai (rumbai) di dua ujung pendek permadani 1,0 × 1,5 (permadaniJas.js; motif kanvas tetap) + lis jahitan tepi
    membulat sekeliling. Origin = alas permadani (y ruang 0,002)."""
    W, L = 1.0, 1.5
    BIND = "#3f2111"
    for s in (-1, 1):
        silinder(f"lis-ujung-{s}", 0.0065, W + 0.01, (0, s * L / 2, 0.0055), "kain", BIND, rot=(0, PI / 2, 0), seg=8)
        silinder(f"lis-sisi-{s}", 0.0065, L - 0.004, (s * W / 2, 0, 0.0055), "kain", BIND, rot=(PI / 2, 0, 0), seg=8)
    rng = ST["rng"]
    for s in (-1, 1):
        n = 44
        for i in range(n):
            x = -W / 2 + 0.012 + i * (W - 0.024) / (n - 1)
            ln = rng.uniform(0.06, 0.085)
            a = rng.uniform(-0.3, 0.3)
            y = s * (L / 2 + ln / 2 - 0.004)
            c = 0.88 + rng.uniform(-0.07, 0.05)
            kotak(f"umbai-{s}-{i}", (0.0058, ln, 0.0018), (x + math.sin(a) * ln / 2 * s, y, -0.0011), "kain", (0.95 * c, 0.9 * c, 0.78 * c),
                  rot=(0, 0, -a * s), bev=0.0)
            if i % 3 == 0:
                silinder(f"simpul-{s}-{i}", 0.0055, 0.008, (x + 0.008, s * (L / 2 + 0.005), 0.0008), "kain", "#d9caa6", rot=(PI / 2, 0, 0), seg=6)
    selesai(ao=dict(jarak=0.02, kuat=0.4, occ=[rect_occ("z", -0.002, -1.0, 1.0, -1.0, 1.0)]))
    return "R29_UmbaiPermadani"


def s23_bantal_duduk():
    """
    Bantal duduk 0,5 × 0,35 × 0,1 (ASET.S23): badan mengembung (bevel besar + puncak/alas inset), lis jahitan di
    pinggang, kancing tufting tengah dua sisi. Kain PUTIH → diwarnai per barang (tint r29:kain = warna S23).
    """
    b = kotak("badan", (0.49, 0.34, 0.078), (0, 0, 0.045), "kain", "#ffffff", bev=0.03, seg=3)
    inset_muka(b, (0, 0, 1), 0.05, 0.012)
    inset_muka(b, (0, 0, -1), 0.06, 0.004)
    _pipa_persegi_kain("lis", -0.245, 0.245, -0.17, 0.17, 0.045, 0.0055, "#7d7d7d")
    for x in (-0.12, 0.12):
        bola(f"kancing-{x}", 0.012, (x, 0, 0.096), "kain", "#6a6a6a", seg=10, ring=6, scale=(1, 1, 0.45))
        bola(f"kancing-bawah-{x}", 0.011, (x, 0, 0.003), "kain", "#6a6a6a", seg=8, ring=5, scale=(1, 1, 0.45))
    selesai(ao=dict(jarak=0.05, kuat=0.45, occ=[rect_occ("z", -0.002, -1.0, 1.0, -1.0, 1.0)]), sudut=60)
    return "R29_S23_BantalDuduk"


def _pipa_persegi_kain(name, x0, x1, y0, y1, z, r, warna, ch=0.035):
    pts2 = [(x0 + ch, y0), (x1 - ch, y0), (x1, y0 + ch), (x1, y1 - ch), (x1 - ch, y1), (x0 + ch, y1), (x0, y1 - ch), (x0, y0 + ch), (x0 + ch, y0)]
    return tabung(name, [(a, b, z) for a, b in pts2], r, "kain", warna, sisi=5, tutup=False)


# ---------------------------------------------------------------- S19 gitar akustik

def catmull(pts, n=6):
    """Titik halus Catmull-Rom melalui pts (ujung diulang)."""
    P = [pts[0]] + list(pts) + [pts[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(n):
            t = k / n
            out.append(tuple(0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
                                    + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in range(len(p1))))
    out.append(tuple(pts[-1]))
    return out


def s19_gitar():
    """
    Gitar akustik 0,38 × 0,1 × 1,0 (ASET.S19), depan +Y, alas = ujung bawah badan (GUITAR_HOLD tetap berlaku).
    Badan lekuk (spline: bout bawah 0,38, pinggang, bout atas) bervelk + lis binding krem, papan atas spruce mengilap
    dengan cincin warna (sunburst tipis), lubang suara + roset, pickguard, bridge + saddle + 6 pin, leher + heel,
    fretboard rosewood + 18 fret (12-TET, skala 65 cm) + penanda, nut, kepala miring ke belakang + 6 tuner, 6 senar.
    """
    half = catmull([(0.0, 0.0), (0.075, 0.01), (0.14, 0.04), (0.178, 0.09), (0.19, 0.16), (0.176, 0.23), (0.137, 0.28),
                    (0.12, 0.305), (0.128, 0.335), (0.141, 0.375), (0.142, 0.415), (0.128, 0.455), (0.098, 0.482), (0.05, 0.495), (0.0, 0.497)], n=2)
    outline = [(x, z) for x, z in half] + [(-x, z) for x, z in reversed(half[1:-1])]
    BODY, TOP, ROSE = "#7a4122", "#d8a35c", "#2a170e"
    prisma("badan", outline, 0.087, (0, 0.045, 0), "cat-kilap", BODY, rot=(PI / 2, 0, 0), bev=0.004, seg=2)
    top = prisma("papan-atas", [(x * 0.992, z * 0.996 + 0.001) for x, z in outline], 0.003, (0, 0.048, 0), "cat-kilap", TOP, rot=(PI / 2, 0, 0))
    inset_muka(top, (0, 0, -1), 0.04, 0.0)  # muka depan (lokal −Z sebelum diputar): cincin verteks untuk tepi gelap (sunburst tipis)
    tabung("binding", [(x, 0.0465, z) for x, z in outline] + [(outline[0][0], 0.0465, outline[0][1])], 0.0025, "plastik", "#efe6d0",
           sisi=4, tutup=False)
    silinder("lubang-suara", 0.044, 0.002, (0, 0.0485, 0.36), "cat-kilap", "#120c08", rot=(PI / 2, 0, 0), seg=20)
    cincin("roset-a", 0.052, 0.003, (0, 0.0485, 0.36), "plastik", "#d8c7a0", rot=(PI / 2, 0, 0), seg=16, sseg=4)
    cincin("roset-b", 0.059, 0.0018, (0, 0.0485, 0.36), "cat-kilap", ROSE, rot=(PI / 2, 0, 0), seg=16, sseg=4)
    # gitar tangan kanan, tegak menghadap kita: senar bas di kiri penonton (+X), pickguard di sisi treble (−X)
    tear = [(-0.055 - 0.05 * math.cos(a), 0.3 + 0.05 * math.sin(a)) for a in [i * 2 * PI / 14 for i in range(14)]]
    tear = [(x, z) for x, z in tear if not (z > 0.33 and x > -0.06)] + [(-0.035, 0.36)]
    prisma("pickguard", tear, 0.001, (0, 0.0492, 0), "cat-kilap", "#3d1d0e", rot=(PI / 2, 0, 0))
    kotak("bridge", (0.15, 0.012, 0.028), (0, 0.054, 0.17), "kayu", ROSE, bev=0.005, seg=2)
    kotak("saddle", (0.075, 0.004, 0.003), (0, 0.0615, 0.176), "plastik", "#efe8d6", bev=0.0008)
    for k in range(6):
        silinder(f"pin-{k}", 0.0028, 0.006, (-0.026 + k * 0.0104, 0.061, 0.162), "plastik", "#f2ecdc", rot=(PI / 2, 0, 0), seg=6)
    # leher, heel, fretboard, fret, penanda, nut
    prisma("leher", [(-0.028, 0.47), (0.028, 0.47), (0.0235, 0.822), (-0.0235, 0.822)], 0.03, (0, 0.05, 0), "kayu", "#8a5a33",
           rot=(PI / 2, 0, 0), bev=0.008, seg=2)
    kotak("heel", (0.058, 0.07, 0.05), (0, 0.006, 0.498), "kayu", "#8a5a33", bev=0.012, seg=2)
    prisma("fretboard", [(-0.029, 0.425), (0.029, 0.425), (0.0235, 0.822), (-0.0235, 0.822)], 0.005, (0, 0.055, 0), "kayu", ROSE, rot=(PI / 2, 0, 0))
    nut_z, scale = 0.822, 0.65
    for n in range(1, 19):
        z = nut_z - scale * (1 - 2 ** (-n / 12))
        if z < 0.43:
            break
        w = 0.047 + (0.058 - 0.047) * (nut_z - z) / (nut_z - 0.425)
        kotak(f"fret-{n}", (w, 0.0024, 0.002), (0, 0.0562, z), "logam", "#d1d1ca", bev=0.0)
        if n in (3, 5, 7, 9, 15):
            zm = (z + nut_z - scale * (1 - 2 ** (-(n - 1) / 12))) / 2
            silinder(f"penanda-{n}", 0.0032, 0.0012, (0, 0.0553, zm), "plastik", "#f0ead8", rot=(PI / 2, 0, 0), seg=6)
    kotak("nut", (0.047, 0.006, 0.005), (0, 0.0565, nut_z + 0.0025), "plastik", "#efe8d6", bev=0.0008)
    # kepala miring ke belakang + tuner
    th = 0.18
    head = empty("kepala", (0, 0.05, nut_z + 0.005), (th, 0, 0))
    prisma("kepala-papan", [(-0.026, 0.0), (0.026, 0.0), (0.041, 0.13), (0.036, 0.172), (-0.036, 0.172), (-0.041, 0.13)], 0.016, (0, 0.0, 0),
           "kayu", ROSE, rot=(PI / 2, 0, 0), bev=0.003, parent=head)
    posts = {}
    for side in (-1, 1):
        for k, zl in enumerate((0.045, 0.09, 0.135)):
            xe = side * (0.031 + zl * 0.08)
            silinder(f"tuner-{side}-{k}", 0.0055, 0.022, (xe + side * 0.011, -0.008, zl), "logam", "#c9c9c2", rot=(0, PI / 2, 0), seg=8, parent=head)
            kotak(f"tuner-kunci-{side}-{k}", (0.013, 0.004, 0.019), (xe + side * 0.028, -0.008, zl), "logam", "#c9c9c2", bev=0.0, parent=head)
            silinder(f"tuner-tiang-{side}-{k}", 0.0028, 0.012, (side * 0.02, 0.005, zl), "logam", "#c9c9c2", rot=(PI / 2, 0, 0), seg=6, parent=head)
            posts[(side, k)] = (side * 0.02, 0.009, zl)
    ct, st = math.cos(th), math.sin(th)
    to_world = lambda p: (p[0], 0.05 + p[1] * ct - p[2] * st, nut_z + 0.005 + p[1] * st + p[2] * ct)  # noqa: E731
    order = [(1, 0), (1, 1), (1, 2), (-1, 2), (-1, 1), (-1, 0)]  # E A D di sisi bas (+X), G B e di sisi treble
    for k in range(6):
        xb, xn = 0.026 - k * 0.0104, 0.0185 - k * 0.0074
        tabung(f"senar-{k}", [(xb, 0.0625, 0.176), (xn, 0.0595, nut_z + 0.004), to_world(posts[order[k]])], 0.0007 + 0.0002 * (5 - k) / 5,
               "logam", "#dcdcd4", sisi=4)
    silinder("tombol-tali", 0.0055, 0.006, (0, 0.0, 0.003), "logam", "#c9c9c2", seg=10)

    def noda(co, n, kls):  # sunburst tipis: verteks keliling papan atas lebih gelap, cincin inset tetap terang
        if kls == "cat-kilap" and n.y > 0.9 and co.y > 0.0475:
            d = min(math.hypot(co.x - x, co.z - z) for x, z in outline)
            return 0.6 if d < 0.006 else 1.0
        return 1.0
    selesai(ao=dict(jarak=0.04, kuat=0.45), noda=noda, sudut=40)
    return "R29_S19_Gitar"


# ---------------------------------------------------------------- S03 whiteboard, S06 piagam berbingkai, S08 bendera meja
# Barang dinding: origin = TENGAH papan (= titik item data.js, sama dengan frameMesh/wallPlane boards.js), +Y = ke ruang.

def _spidol(name, x, warna_tutup, z, y):
    silinder(f"{name}-badan", 0.0085, 0.1, (x, y, z), "plastik", "#f1f1ee", rot=(0, PI / 2, 0), seg=10, bev=0.002)
    silinder(f"{name}-tutup", 0.0095, 0.035, (x - 0.065, y, z), "plastik", warna_tutup, rot=(0, PI / 2, 0), seg=10, bev=0.002)
    kotak(f"{name}-klip", (0.028, 0.003, 0.004), (x - 0.065, y, z + 0.0105), "plastik", warna_tutup, bev=0.0008)
    silinder(f"{name}-ekor", 0.006, 0.008, (x + 0.054, y, z), "plastik", warna_tutup, rot=(0, PI / 2, 0), seg=8)


def s03_whiteboard():
    """Bingkai aluminium berprofil membulat (luar 1,24 × 0,94, menutup tepi papan kanvas 2 mm), 4 tutup sudut plastik,
    baki spidol profil L + tutup ujung, 2 spidol (badan, tutup, klip), penghapus (laken + gagang), 2 magnet bulat."""
    W, H, B = 1.24, 0.94, 0.022
    ya, yb = -0.025, 0.027
    for nm, (a, b) in (("atas", ((-W / 2, ya, H / 2 - B), (W / 2, yb, H / 2))), ("bawah", ((-W / 2, ya, -H / 2), (W / 2, yb, -H / 2 + B))),
                       ("kiri", ((-W / 2, ya, -H / 2 + B), (-W / 2 + B, yb, H / 2 - B))), ("kanan", ((W / 2 - B, ya, -H / 2 + B), (W / 2, yb, H / 2 - B)))):
        kotak_ab(f"bingkai-{nm}", a, b, "logam", "#c9ccd0", bev=0.004, seg=2)
    for sx in (-1, 1):
        for sz in (-1, 1):
            kotak(f"tutup-sudut-{sx}-{sz}", (0.04, 0.058, 0.04), (sx * (W / 2 - 0.012), 0.001, sz * (H / 2 - 0.012)), "plastik", "#4a4f55",
                  bev=0.01, seg=2)
    zt = -H / 2 - 0.006
    kotak("baki-alas", (1.0, 0.075, 0.006), (0, 0.0125, zt), "logam", "#c3c6ca", bev=0.0015)
    kotak("baki-bibir", (1.0, 0.004, 0.02), (0, 0.048, zt + 0.007), "logam", "#c3c6ca", bev=0.0012)
    for s in (-1, 1):
        kotak(f"baki-ujung-{s}", (0.012, 0.08, 0.024), (s * 0.506, 0.012, zt + 0.006), "plastik", "#4a4f55", bev=0.003, seg=2)
    _spidol("spidol-biru", -0.2, "#1d4fbf", zt + 0.012, 0.03)
    _spidol("spidol-merah", -0.03, "#c62828", zt + 0.012, 0.022)
    kotak("penghapus-laken", (0.13, 0.05, 0.01), (0.26, 0.022, zt + 0.008), "kain", "#3a3d42", bev=0.002)
    kotak("penghapus-gagang", (0.13, 0.05, 0.022), (0.26, 0.022, zt + 0.024), "plastik", "#2f5fa8", bev=0.006, seg=2)
    for x, c in ((-0.52, "#e53935"), (0.5, "#fbc02d")):
        silinder(f"magnet-{x}", 0.015, 0.008, (x, 0.024, 0.37), "plastik", c, rot=(PI / 2, 0, 0), seg=14, bev=0.002)
    selesai(ao=dict(jarak=0.05, kuat=0.5, occ=[rect_occ("y", -0.025, -1.0, 1.0, -0.8, 0.8)]))
    return "R29_S03_Whiteboard"


def s06_piagam_bingkai():
    """Bingkai piagam kayu 0,41 × 0,31 berprofil bertingkat (dasar + manik depan), fillet emas di tepi dalam, kaca di
    depan cetakan atlas (cetakan tetap dari boards.js di offset 0,011)."""
    W, H, B = 0.41, 0.31, 0.03
    for nm, (a, b) in (("atas", ((-W / 2, -0.01, H / 2 - B), (W / 2, 0.009, H / 2))), ("bawah", ((-W / 2, -0.01, -H / 2), (W / 2, 0.009, -H / 2 + B))),
                       ("kiri", ((-W / 2, -0.01, -H / 2 + B), (-W / 2 + B, 0.009, H / 2 - B))), ("kanan", ((W / 2 - B, -0.01, -H / 2 + B), (W / 2, 0.009, H / 2 - B)))):
        kotak_ab(f"rangka-{nm}", a, b, "kayu", "#3a2620", bev=0.002, seg=2)
    for nm, (a, b) in (("atas", ((-W / 2, 0.009, H / 2 - 0.014), (W / 2, 0.017, H / 2))), ("bawah", ((-W / 2, 0.009, -H / 2), (W / 2, 0.017, -H / 2 + 0.014))),
                       ("kiri", ((-W / 2, 0.009, -H / 2 + 0.014), (-W / 2 + 0.014, 0.017, H / 2 - 0.014))),
                       ("kanan", ((W / 2 - 0.014, 0.009, -H / 2 + 0.014), (W / 2, 0.017, H / 2 - 0.014)))):
        kotak_ab(f"manik-{nm}", a, b, "kayu", "#7a5444", bev=0.0035, seg=2)
    wi, hi = W - 2 * B, H - 2 * B
    f = 0.008  # fillet emas tepi dalam, menutup tepi cetakan 5 mm
    for nm, (a, b) in (("atas", ((-wi / 2 - 0.002, 0.009, hi / 2 - f + 0.003), (wi / 2 + 0.002, 0.0145, hi / 2 + 0.002))),
                       ("bawah", ((-wi / 2 - 0.002, 0.009, -hi / 2 - 0.002), (wi / 2 + 0.002, 0.0145, -hi / 2 + f - 0.003))),
                       ("kiri", ((-wi / 2 - 0.002, 0.009, -hi / 2), (-wi / 2 + f - 0.003, 0.0145, hi / 2))),
                       ("kanan", ((wi / 2 - f + 0.003, 0.009, -hi / 2), (wi / 2 + 0.002, 0.0145, hi / 2)))):
        kotak_ab(f"fillet-{nm}", a, b, "krom", "#d4b25e", bev=0.0012, seg=2)
    kotak("kaca", (wi + 0.006, 0.0015, hi + 0.006), (0, 0.0128, 0), "kaca", "#eef6f8", bev=0.0)
    selesai(ao=dict(jarak=0.03, kuat=0.5, occ=[rect_occ("y", -0.0105, -0.4, 0.4, -0.3, 0.3)]))
    return "R29_S06_PiagamBingkai"


def s08_bendera_meja():
    """Dudukan bendera meja 3 tiang (kain = atlas boards.js): alas kayu dua susun bervelk, soket, tiang krom, cincin
    pengait kain, kepala bola + ujung tombak."""
    kotak("alas-bawah", (0.3, 0.12, 0.02), (0, 0, 0.01), "kayu", "#3e2723", bev=0.004, seg=2)
    kotak("alas-atas", (0.26, 0.08, 0.016), (0, 0, 0.028), "kayu", "#4a2f27", bev=0.004, seg=2)
    for i, x in enumerate((-0.1, 0.0, 0.1)):
        silinder(f"soket-{i}", 0.008, 0.016, (x, 0, 0.044), "krom", "#d6d6d0", seg=12, bev=0.002)
        silinder(f"tiang-{i}", 0.0035, 0.535, (x, 0, 0.3195), "krom", "#d6d6d0", seg=8)
        for z in (0.47, 0.565):
            cincin(f"pengait-{i}-{z}", 0.005, 0.0012, (x, 0, z), "krom", "#d6d6d0", seg=8, sseg=4)
        bola(f"kepala-{i}", 0.0085, (x, 0, 0.588), "krom", "#d9b96a", seg=10, ring=6)
        silinder(f"tombak-{i}", 0.004, 0.012, (x, 0, 0.6 - 0.006), "krom", "#d9b96a", seg=8, r2=0.0)
    selesai(ao=dict(jarak=0.04, kuat=0.45, occ=[rect_occ("z", 0.0, -0.4, 0.4, -0.3, 0.3)]))
    return "R29_S08_BenderaMeja"


# ---------------------------------------------------------------- langkah 7: alas kaki, gelas, ransel, spanduk, piala

def ubah(o, fn):
    """Ubah posisi verteks lokal objek: fn(Vector) → (x, y, z)."""
    for v in o.data.vertices:
        v.co = fn(v.co.copy())
    o.data.update()
    return o


def _telapak(panjang=0.28, lebar=0.1, n=2):
    """Garis keliling telapak (x = panjang, tumit di −x, jari di +x), simetris kiri-kanan."""
    L, W = panjang / 2, lebar / 2
    half = catmull([(-L, 0.0), (-L + 0.01, W * 0.62), (-L + 0.04, W * 0.76), (-0.04 * L / 0.14, W * 0.72), (0.04 * L / 0.14, W * 0.96),
                    (0.1 * L / 0.14, W * 0.92), (L - 0.012, W * 0.58), (L, 0.0)], n=n)
    return [(x, y) for x, y in half] + [(x, -y) for x, y in reversed(half[1:-1])]


def _sepatu_kets(name, loc, rot, tinggi=0.075):
    """Satu sepatu kets: sol karet putih bervelk, badan kain (diwarnai runtime) berpuncak di punggung kaki, lubang leher gelap,
    lidah, 5 tali silang, garis samping, tab tumit."""
    e = empty(name, loc, (0, 0, rot))
    out = _telapak()
    prisma(f"{name}-sol", out, 0.024, (0, 0, 0), "plastik", "#f4f3ef", bev=0.004, seg=1, parent=e)
    up = prisma(f"{name}-badan", [(x * 0.95, y * 0.93) for x, y in out], 0.05, (0, 0, 0.022), "kain", "#ffffff", parent=e)

    def h(x):  # tinggi badan: jari rendah, punggung kaki naik, leher di belakang
        return 0.018 + (tinggi - 0.022 - 0.018) * smooth01(0.13, -0.02, x) - 0.012 * smooth01(-0.06, -0.12, x)
    ubah(up, lambda c: (c.x, c.y, c.z if c.z < 0.001 else h(c.x)))
    bevel(up, 0.012, 1, angle=50)
    bola(f"{name}-leher", 0.032, (-0.075, 0, h(-0.075) + 0.022 + 0.001), "plastik", "#1c1c1c", seg=10, ring=4, scale=(1.25, 0.95, 0.12), parent=e)
    kotak(f"{name}-lidah", (0.05, 0.04, 0.008), (-0.035, 0, h(-0.035) + 0.026), "kain", "#d0d0d0", rot=(0, -0.45, 0), bev=0.003, parent=e)
    for k in range(5):
        x = -0.02 + k * 0.017
        kotak(f"{name}-tali-{k}", (0.006, 0.052, 0.004), (x, 0, h(x) + 0.024), "plastik", "#f6f6f6", rot=(0, -0.35, 0), bev=0.0, parent=e)
    for s in (-1, 1):
        kotak(f"{name}-garis-{s}", (0.11, 0.003, 0.012), (-0.01, s * 0.0445, 0.04), "plastik", "#e9e9e9", rot=(0, 0.18, 0), bev=0.0, parent=e)
    kotak(f"{name}-tab", (0.008, 0.02, 0.03), (-0.139, 0, 0.055), "plastik", "#e9e9e9", bev=0.003, parent=e)
    return e


def s21_sepatu_kets():
    """Sepasang kets (S21, warna badan dari data: hitam/putih lewat tint r29:kain)."""
    _sepatu_kets("kanan", (0.0, -0.062, 0.0), -0.04)
    _sepatu_kets("kiri", (0.012, 0.062, 0.0), 0.07)
    selesai(ao=dict(jarak=0.04, kuat=0.5, occ=[rect_occ("z", 0.0, -0.4, 0.4, -0.3, 0.3)]), sudut=45)
    return "R29_S21_SepatuKets"


def s21_sandal_jepit():
    """Sepasang sandal jepit (S21 biru): sol dua lapis (atas putih, bawah berwarna = tint r29:plastik), tali Y melengkung
    dari tiang jari ke kedua sisi."""
    for name, y, a in (("kanan", -0.06, -0.08), ("kiri", 0.064, 0.12)):
        e = empty(name, (0.0, y, 0.0), (0, 0, a))
        out = _telapak(0.26, 0.095)
        prisma(f"{name}-sol-bawah", out, 0.008, (0, 0, 0), "plastik", "#ffffff", bev=0.002, parent=e)
        prisma(f"{name}-sol-atas", [(x * 0.99, yy * 0.99) for x, yy in out], 0.007, (0, 0, 0.008), "kain", "#f2f2ee", bev=0.002, parent=e)
        for s in (-1, 1):
            tabung(f"{name}-tali-{s}", [(0.07, 0.0, 0.016), (0.055, s * 0.012, 0.03), (0.02, s * 0.03, 0.033), (-0.015, s * 0.043, 0.024),
                                       (-0.025, s * 0.045, 0.016)], 0.0055, "plastik", "#ffffff", sisi=5, parent=e)
        silinder(f"{name}-tiang", 0.005, 0.012, (0.07, 0.0, 0.019), "plastik", "#ffffff", seg=8, parent=e)
    selesai(ao=dict(jarak=0.03, kuat=0.45, occ=[rect_occ("z", 0.0, -0.4, 0.4, -0.3, 0.3)]), sudut=45)
    return "R29_S21_SandalJepit"


def s21_pantofel():
    """Sepasang sepatu pantofel kulit (S21 coklat = tint r29:kulit): sol tipis gelap + hak, badan kulit mengilap rendah,
    jahitan apron di punggung, 3 tali, lubang leher."""
    for name, y, a in (("kanan", -0.058, 0.05), ("kiri", 0.06, -0.1)):
        e = empty(name, (0.0, y, 0.0), (0, 0, a))
        out = _telapak(0.285, 0.095)
        prisma(f"{name}-sol", out, 0.012, (0, 0, 0), "plastik", "#2b211c", bev=0.002, parent=e)
        kotak(f"{name}-hak", (0.06, 0.07, 0.02), (-0.105, 0, 0.01), "plastik", "#2b211c", bev=0.003, parent=e)
        up = prisma(f"{name}-badan", [(x * 0.97, yy * 0.94) for x, yy in out], 0.05, (0, 0, 0.012), "kulit", "#ffffff", parent=e)

        def h(x):
            return 0.022 + 0.034 * smooth01(0.13, 0.0, x) - 0.008 * smooth01(-0.07, -0.13, x)
        ubah(up, lambda c, h=h: (c.x, c.y, c.z if c.z < 0.001 else h(c.x)))
        bevel(up, 0.01, 1, angle=50)
        bola(f"{name}-leher", 0.03, (-0.072, 0, h(-0.072) + 0.013), "plastik", "#181412", seg=10, ring=4, scale=(1.3, 0.95, 0.12), parent=e)
        cincin(f"{name}-apron", 0.026, 0.0018, (0.055, 0, h(0.055) + 0.011), "kulit", "#b0b0b0", rot=(0, 0, -PI / 2), seg=12, sseg=4, busur=PI, parent=e)
        for k in range(3):
            kotak(f"{name}-tali-{k}", (0.005, 0.04, 0.003), (-0.03 + k * 0.016, 0, h(-0.03 + k * 0.016) + 0.012), "plastik", "#1a1410",
                  rot=(0, -0.3, 0), bev=0.001, parent=e)
    selesai(ao=dict(jarak=0.04, kuat=0.5, occ=[rect_occ("z", 0.0, -0.4, 0.4, -0.3, 0.3)]), sudut=45)
    return "R29_S21_Pantofel"


def s21_sandal_gunung():
    """Sepasang sandal gunung (S21 abu muda = tint r29:kain pada tali): sol karet tebal bergerigi, alas kaki, 3 tali
    anyaman melengkung + gesper logam."""
    for name, y, a in (("kanan", -0.062, -0.02), ("kiri", 0.064, 0.09)):
        e = empty(name, (0.0, y, 0.0), (0, 0, a))
        out = _telapak(0.27, 0.1)
        prisma(f"{name}-sol", out, 0.022, (0, 0, 0), "plastik", "#2a2b2d", bev=0.003, seg=1, parent=e)
        prisma(f"{name}-alas", [(x * 0.97, yy * 0.93) for x, yy in out], 0.006, (0, 0, 0.022), "plastik", "#5a4a3c", bev=0.002, parent=e)
        for k in range(7):  # gerigi sol menonjol di sisi samping
            kotak(f"{name}-gerigi-{k}", (0.008, 0.1, 0.006), (-0.11 + k * 0.035, 0, 0.004), "plastik", "#1d1e20", bev=0.0, parent=e)
        for k, (x, w) in enumerate(((0.06, 0.03), (-0.02, 0.028), (-0.1, 0.022))):
            tabung(f"{name}-tali-{k}", [(x, -0.05, 0.026), (x, -0.045, 0.05), (x, -0.02, 0.062), (x, 0.02, 0.062), (x, 0.045, 0.05), (x, 0.05, 0.026)],
                   w / 2, "kain", "#ffffff", sisi=4, parent=e)
            kotak(f"{name}-gesper-{k}", (0.022, 0.006, 0.018), (x, 0.047, 0.05), "logam", "#7b7f84", rot=(0.6, 0, 0), bev=0.0, parent=e)
    selesai(ao=dict(jarak=0.04, kuat=0.5, occ=[rect_occ("z", 0.0, -0.4, 0.4, -0.3, 0.3)]), sudut=45)
    return "R29_S21_SandalGunung"


def s18_gelas_kopi():
    """Mug keramik putih (S18 kopi): dinding sedikit melengkung, bibir tebal, kopi + cincin krema, gagang tebal."""
    putar("mug", [(0.0, 0.0), (0.033, 0.0), (0.0365, 0.004), (0.039, 0.05), (0.0405, 0.094), (0.0385, 0.097), (0.0355, 0.094),
                  (0.0345, 0.012), (0.0, 0.012)], (0, 0, 0), "cat-kilap", "#f4f2ec", seg=20, tutup=False)
    silinder("kopi", 0.0352, 0.002, (0, 0, 0.078), "cat-kilap", "#3b2416", seg=20)
    cincin("krema", 0.031, 0.002, (0, 0, 0.0795), "cat-kilap", "#a8774a", seg=20, sseg=4)
    cincin("gagang", 0.024, 0.0065, (0.039, 0, 0.05), "cat-kilap", "#f4f2ec", rot=(PI / 2, PI / 2, 0), seg=10, sseg=6, busur=PI)
    selesai(ao=dict(jarak=0.03, kuat=0.45, occ=[rect_occ("z", 0.0, -0.2, 0.2, -0.2, 0.2)]), sudut=50)
    return "R29_S18_GelasKopi"


def s18_es_teh():
    """Gelas plastik es teh (S18 plastik): gelas bening kerucut terpancung, teh coklat-jingga + es batu, tutup segel datar
    bermotif, sedotan merah menembus segel."""
    putar("gelas", [(0.0, 0.0), (0.03, 0.0), (0.04, 0.1), (0.0415, 0.1), (0.0315, 0.0015), (0.0, 0.0015)], (0, 0, 0), "kaca", "#e8f2f4",
          seg=20, tutup=False)
    putar("teh", [(0.0, 0.003), (0.0298, 0.003), (0.0372, 0.074), (0.0, 0.074)], (0, 0, 0), "cat-kilap", "#a4561c", seg=20)
    rng = ST["rng"]
    for k in range(4):
        kotak(f"es-{k}", (0.016, 0.016, 0.014), (rng.uniform(-0.012, 0.012), rng.uniform(-0.012, 0.012), 0.066 + k * 0.005), "kaca", "#f4fbff",
              rot=(rng.uniform(0, 1), rng.uniform(0, 1), rng.uniform(0, 1)), bev=0.003)
    silinder("segel", 0.0412, 0.0012, (0, 0, 0.1004), "plastik", "#f6f1de", seg=20)
    cincin("segel-motif", 0.026, 0.0015, (0, 0, 0.1015), "plastik", "#d9452c", seg=16, sseg=4)
    tabung("sedotan", [(0.008, 0.004, 0.02), (0.01, 0.005, 0.1), (0.014, 0.006, 0.16)], 0.0032, "plastik", "#d32f2f", sisi=6)
    selesai(ao=dict(jarak=0.03, kuat=0.4, occ=[rect_occ("z", 0.0, -0.2, 0.2, -0.2, 0.2)]), sudut=50)
    return "R29_S18_EsTeh"


def s20_tas_ransel():
    """
    Ransel 0,3 × 0,2 × 0,45 (S20): badan membulat (kain PUTIH → tint r29:kain = warna per barang), saku depan, ritsleting
    + penarik logam, saku jaring samping, alas gelap, tali bahu berbusa di punggung (−Y), pegangan atas, tempelan logo.
    """
    b = kotak("badan", (0.29, 0.17, 0.42), (0, 0, 0.215), "kain", "#ffffff", bev=0.05, seg=3)
    inset_muka(b, (0, 0, 1), 0.06, 0.018)
    inset_muka(b, (0, 1, 0), 0.05, 0.01)
    s = kotak("saku-depan", (0.22, 0.06, 0.19), (0, 0.095, 0.14), "kain", "#d9d9d9", bev=0.028, seg=2)
    inset_muka(s, (0, 1, 0), 0.04, 0.008)
    kotak_ab("alas", (-0.135, -0.075, 0.0), (0.135, 0.075, 0.03), "plastik", "#1e1e20", bev=0.012, seg=2)
    tabung("ritsleting-atas", [(-0.12, 0.072, 0.33), (-0.08, 0.083, 0.39), (0.0, 0.086, 0.41), (0.08, 0.083, 0.39), (0.12, 0.072, 0.33)],
           0.004, "plastik", "#1e1e20", sisi=4)
    tabung("ritsleting-saku", [(-0.09, 0.127, 0.2), (0.0, 0.13, 0.215), (0.09, 0.127, 0.2)], 0.0035, "plastik", "#1e1e20", sisi=4)
    for nm, p in (("penarik-a", (0.07, 0.09, 0.385)), ("penarik-b", (0.05, 0.13, 0.205))):
        kotak(nm, (0.012, 0.004, 0.028), p, "logam", "#b9bcc0", rot=(0.2, 0, 0), bev=0.0015)
    for sx in (-1, 1):
        k = kotak(f"saku-samping-{sx}", (0.03, 0.12, 0.14), (sx * 0.148, 0.0, 0.1), "kain", "#3a3a3a", bev=0.012, seg=2)
        inset_muka(k, (sx, 0, 0), 0.015, -0.004)
        tabung(f"tali-bahu-{sx}", [(sx * 0.07, -0.088, 0.39), (sx * 0.075, -0.11, 0.3), (sx * 0.08, -0.11, 0.16), (sx * 0.1, -0.09, 0.05)],
               0.014, "kain", "#8a8a8a", sisi=4)
    tabung("pegangan", [(-0.04, -0.03, 0.41), (-0.03, -0.035, 0.45), (0.03, -0.035, 0.45), (0.04, -0.03, 0.41)], 0.007, "plastik", "#1e1e20", sisi=5)
    kotak("logo", (0.05, 0.003, 0.03), (0, 0.128, 0.11), "plastik", "#e8e2d0", bev=0.001)
    selesai(ao=dict(jarak=0.06, kuat=0.5, occ=[rect_occ("z", 0.0, -0.5, 0.5, -0.5, 0.5)]), sudut=50)
    return "R29_S20_TasRansel"


def s12_spanduk():
    """Spanduk vinil tergulung 2 m (S12): gulungan putih dengan lapisan cetak berwarna tersingkap, ujung spiral (cincin)
    + inti pipa, 2 ikatan tali rafia."""
    silinder("gulungan", 0.048, 1.98, (0, 0, 0.99), "plastik", "#f2efe6", seg=16, bev=0.006, bseg=2)
    # lapisan cetak terluar tersingkap ±125° (sisi lain masih putih)
    bm = bmesh.new()
    a0, a1, n, r = 0.6, 2.8, 8, 0.0492
    rows = [[bm.verts.new((r * math.cos(a0 + (a1 - a0) * i / n), r * math.sin(a0 + (a1 - a0) * i / n), z)) for i in range(n + 1)] for z in (0.2, 1.78)]
    for i in range(n):
        bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
    _obj("lapis-cetak", bm, "plastik", "#d9661f")
    for z, nm in ((1.985, "atas"), (-0.005 + 0.005, "bawah")):
        for k, rr in enumerate((0.04, 0.03, 0.022)):
            cincin(f"spiral-{nm}-{k}", rr, 0.0012, (0, 0, z), "plastik", "#cfcabd", seg=14, sseg=4)
        silinder(f"inti-{nm}", 0.016, 0.006, (0, 0, z), "plastik", "#8a6a43", seg=12)
        silinder(f"lubang-{nm}", 0.011, 0.007, (0, 0, z), "plastik", "#151515", seg=10)
    for z in (0.45, 1.55):
        cincin(f"tali-{z}", 0.05, 0.0028, (0, 0, z), "kain", "#c0392b", seg=16, sseg=4)
    selesai(ao=dict(jarak=0.03, kuat=0.4), sudut=40)
    return "R29_S12_Spanduk"


EMAS, PERAK, PERUNGGU = "#d9b04a", "#c7cbd0", "#b9774a"


def _alas_piala(name, w, h1, h2, z0=0.0):
    kotak(f"{name}-kayu", (w, w, h1), (0, 0, z0 + h1 / 2), "kayu", "#3a2418", bev=0.004, seg=2)
    kotak(f"{name}-marmer", (w * 0.74, w * 0.74, h2), (0, 0, z0 + h1 + h2 / 2), "cat-kilap", "#ece8e0", bev=0.003, seg=2)
    kotak(f"{name}-plakat", (w * 0.42, 0.002, h1 * 0.5), (0, w / 2 + 0.001, z0 + h1 / 2), "krom", EMAS, bev=0.0)
    return z0 + h1 + h2


def s07_piala_cawan():
    """Piala cawan klasik bertutup (emas): alas kayu + marmer + plakat, batang berbuku, cawan bergaris pinggang, 2 pegangan,
    tutup + figur bintang."""
    z = _alas_piala("alas", 0.15, 0.05, 0.06)
    putar("batang", [(0.03, z), (0.026, z + 0.012), (0.012, z + 0.03), (0.018, z + 0.042), (0.011, z + 0.06), (0.02, z + 0.08), (0.0, z + 0.081)],
          (0, 0, 0), "krom", EMAS, seg=16)
    zc = z + 0.08
    putar("cawan", [(0.0, zc), (0.02, zc), (0.045, zc + 0.03), (0.06, zc + 0.08), (0.064, zc + 0.12), (0.066, zc + 0.125), (0.0615, zc + 0.125),
                    (0.0585, zc + 0.08), (0.0, zc + 0.06)], (0, 0, 0), "krom", EMAS, seg=20)
    cincin("cawan-garis", 0.058, 0.0025, (0, 0, zc + 0.075), "krom", "#b8923a", seg=20, sseg=4)
    for s in (-1, 1):  # pegangan setengah cincin tegak di sisi ±x, puncak menjauhi cawan (lebar total ≤ 0,15)
        cincin(f"pegangan-{s}", 0.017, 0.005, (s * 0.057, 0, zc + 0.075), "krom", EMAS, rot=(PI / 2, s * PI / 2, 0), seg=10, sseg=6, busur=PI)
    zt = zc + 0.125
    putar("tutup", [(0.0, zt), (0.062, zt), (0.06, zt + 0.006), (0.035, zt + 0.025), (0.012, zt + 0.035), (0.008, zt + 0.05), (0.0, zt + 0.05)],
          (0, 0, 0), "krom", EMAS, seg=20)
    bola("figur", 0.016, (0, 0, zt + 0.064), "krom", EMAS, seg=10, ring=6)
    selesai(ao=dict(jarak=0.04, kuat=0.45, occ=[rect_occ("z", 0.0, -0.3, 0.3, -0.3, 0.3)]), sudut=40)
    return "R29_S07_PialaCawan"


def s07_piala_tiang():
    """Piala bertingkat (perak + tiang plastik biru, khas lomba kampus): 2 alas, 4 tiang biru, panggung, cawan kecil + bintang."""
    z = _alas_piala("alas", 0.15, 0.045, 0.03)
    for sx in (-1, 1):
        for sy in (-1, 1):
            silinder(f"tiang-{sx}-{sy}", 0.008, 0.14, (sx * 0.038, sy * 0.038, z + 0.07), "cat-kilap", "#1f5fbf", seg=10)
    kotak("panggung", (0.11, 0.11, 0.012), (0, 0, z + 0.146), "krom", PERAK, bev=0.003, seg=2)
    z2 = z + 0.152
    putar("cawan", [(0.0, z2), (0.022, z2), (0.012, z2 + 0.02), (0.016, z2 + 0.03), (0.042, z2 + 0.08), (0.045, z2 + 0.1), (0.041, z2 + 0.1),
                    (0.038, z2 + 0.082), (0.0, z2 + 0.06)], (0, 0, 0), "krom", PERAK, seg=18)
    star = [(0.028 * math.cos(PI / 2 + i * PI / 5) * (1 if i % 2 == 0 else 0.45), 0.028 * math.sin(PI / 2 + i * PI / 5) * (1 if i % 2 == 0 else 0.45))
            for i in range(10)]
    prisma("bintang", star, 0.008, (0, 0.004, z2 + 0.14), "krom", EMAS, rot=(PI / 2, 0, 0), bev=0.001)
    silinder("bintang-batang", 0.004, 0.03, (0, 0, z2 + 0.105), "krom", PERAK, seg=8)
    selesai(ao=dict(jarak=0.04, kuat=0.45, occ=[rect_occ("z", 0.0, -0.3, 0.3, -0.3, 0.3)]), sudut=40)
    return "R29_S07_PialaTiang"


def s07_piala_mangkuk():
    """Piala mangkuk perunggu yang KEHILANGAN tutupnya (TEKS.piala): alas, kaki pendek, mangkuk lebar dengan alur dudukan
    tutup kosong di bibir."""
    z = _alas_piala("alas", 0.14, 0.05, 0.05)
    putar("kaki", [(0.045, z), (0.03, z + 0.012), (0.014, z + 0.03), (0.016, z + 0.06), (0.0, z + 0.061)], (0, 0, 0), "krom", PERUNGGU, seg=18)
    zc = z + 0.06
    putar("mangkuk", [(0.0, zc), (0.025, zc), (0.055, zc + 0.03), (0.068, zc + 0.07), (0.07, zc + 0.095), (0.0665, zc + 0.095),
                      (0.0645, zc + 0.07), (0.0, zc + 0.05)], (0, 0, 0), "krom", PERUNGGU, seg=22)
    cincin("alur-tutup", 0.064, 0.002, (0, 0, zc + 0.09), "krom", "#7a4a2a", seg=22, sseg=4)
    for k in range(2):
        cincin(f"hias-{k}", 0.062 - k * 0.006, 0.0022, (0, 0, zc + 0.05 + k * 0.012), "krom", "#d79a62", seg=22, sseg=4)
    selesai(ao=dict(jarak=0.04, kuat=0.45, occ=[rect_occ("z", 0.0, -0.3, 0.3, -0.3, 0.3)]), sudut=40)
    return "R29_S07_PialaMangkuk"


# ---------------------------------------------------------------- langkah 8: lampu TL berkap, AC split, bola futsal, stopkontak, saklar

def s24_lampu_tl():
    """Armatur TL plafon (S24): badan batten putih, kap reflektor V cat putih + tutup ujung, 2 soket, tabung
    1,2 m (kelas tl → bahan emisif lighting.js) + ujung logam. Titik asal = titik gantung di plafon, menggantung ke −Z;
    panjang searah Y."""
    kotak("badan", (0.07, 1.26, 0.045), (0, 0, -0.0225), "cat", "#f2f2f0", bev=0.004, seg=2)
    for s in (-1, 1):
        kotak(f"kap-{s}", (0.085, 1.26, 0.0025), (s * 0.068, 0, -0.06), "cat", "#f6f6f4", rot=(0, s * 0.62, 0), bev=0.0)
        kotak(f"kap-bibir-{s}", (0.006, 1.26, 0.012), (s * 0.104, 0, -0.084), "cat", "#f2f2f0", bev=0.0015)
    for t in (-1, 1):
        prisma(f"kap-ujung-{t}", [(-0.108, -0.09), (0.108, -0.09), (0.035, -0.04), (-0.035, -0.04)], 0.004, (0, t * 0.63 - (0.002 if t > 0 else -0.002), 0),
               "cat", "#f2f2f0", rot=(PI / 2, 0, 0))
        kotak(f"soket-{t}", (0.03, 0.022, 0.04), (0, t * 0.6, -0.065), "plastik", "#f4f4f2", bev=0.004, seg=2)
        silinder(f"tabung-ujung-{t}", 0.0135, 0.022, (0, t * 0.585, -0.078), "logam", "#c8ccd0", rot=(PI / 2, 0, 0), seg=12)
    silinder("tabung", 0.013, 1.15, (0, 0, -0.078), "tl", "#ffffff", rot=(PI / 2, 0, 0), seg=12, caps=False)
    selesai(ao=dict(jarak=0.06, kuat=0.45, occ=[rect_occ("z", 0.0, -1.0, 1.0, -1.0, 1.0)]), sudut=40)
    return "R29_S24_LampuTL"


def ac_split():
    """AC split dinding (foto 5–8): badan membulat putih, panel depan bergaris, celah keluar gelap + sirip arah angin,
    kisi isap atas, jendela tampilan + LED, plakat; tutup pipa turun di ujung kiri. Asal = tengah alas unit, depan +Y."""
    L, D, Hh = 0.9, 0.2, 0.27
    b = kotak("badan", (L, D, Hh), (0, 0, Hh / 2), "plastik", "#f4f5f6", bev=0.025, seg=3)
    inset_muka(b, (0, 1, 0), 0.03, 0.006)
    kotak("panel-garis", (L - 0.05, 0.004, 0.004), (0, D / 2 + 0.006, 0.1), "plastik", "#dcdfe2", bev=0.0)
    kotak("celah-keluar", (0.78, 0.05, 0.022), (0, D / 2 - 0.02, 0.035), "plastik", "#2a2d31", bev=0.004)
    kotak("sirip", (0.77, 0.06, 0.007), (0, D / 2 - 0.005, 0.024), "plastik", "#e8eaec", rot=(0.55, 0, 0), bev=0.002)
    for k in range(12):
        kotak(f"kisi-atas-{k}", (0.82, 0.006, 0.003), (0, -0.066 + k * 0.012, Hh - 0.0005), "plastik", "#c9cdd1", bev=0.0)
    kotak("layar", (0.07, 0.002, 0.022), (0.33, D / 2 + 0.0065, 0.07), "cat-kilap", "#1b2a33", bev=0.0)
    for k, c in enumerate(("#3ddc84", "#4aa3ff")):
        bola(f"led-{k}", 0.0025, (0.36 + k * 0.012, D / 2 + 0.007, 0.05), "cat-kilap", c, seg=6, ring=4)
    kotak("plakat", (0.06, 0.002, 0.01), (0, D / 2 + 0.007, 0.18), "krom", "#cfd3d7", bev=0.0)
    kotak("tutup-pipa-mendatar", (0.12, 0.06, 0.06), (-L / 2 - 0.04, -D / 2 + 0.035, 0.12), "plastik", "#eef0f2", bev=0.006, seg=2)
    kotak("tutup-pipa-turun", (0.07, 0.055, 0.45), (-L / 2 - 0.07, -D / 2 + 0.035, 0.12 - 0.225), "plastik", "#eef0f2", bev=0.006, seg=2)
    selesai(ao=dict(jarak=0.06, kuat=0.5, occ=[rect_occ("y", -D / 2 - 0.004, -1.0, 1.0, -1.0, 0.6)]), sudut=40)
    return "R29_AcSplit"


def bola_futsal():
    """Bola futsal ukuran 4 (r 10,5 cm, foto: oranye): ikosahedron terpancung (12 segi-5 gelap + 20 segi-6 oranye)
    diproyeksikan ke bola, tiap panel diinset (alur jahitan) lalu sedikit menggembung. Asal = titik sentuh lantai."""
    R = 0.105
    ico = bmesh.new()
    bmesh.ops.create_icosphere(ico, subdivisions=1, radius=1.0)
    pent = [v.co.normalized() for v in ico.verts]  # pusat panel segi-5 = titik sudut ikosahedron
    hexa = [f.calc_center_median().normalized() for f in ico.faces]  # pusat panel segi-6 = pusat muka
    ico.free()
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=R)
    bmesh.ops.bevel(bm, geom=list(bm.verts), offset=33.3, offset_type="PERCENT", segments=1, affect="VERTICES")
    for v in bm.verts:
        v.co = v.co.normalized() * R
    bmesh.ops.inset_individual(bm, faces=list(bm.faces), thickness=0.0045, depth=-0.0018, use_even_offset=True)  # alur jahitan
    bmesh.ops.inset_individual(bm, faces=[f for f in bm.faces if f.calc_area() > 0.0008], thickness=0.012, depth=0.0022, use_even_offset=True)
    o = _obj("bola", bm, "plastik", "#ef6c1a", loc=(0, 0, R - 0.006))  # panel terdalam ±6 mm di bawah R → tetap menyentuh lantai
    me = o.data
    attr = me.color_attributes[COL]
    cols = [0.0] * (len(attr.data) * 4)
    attr.data.foreach_get("color_srgb", cols)
    dark = hexrgb("#1d2a4a")
    for p in me.polygons:  # tiap muka ikut panel terdekat; panel segi-5 gelap
        c = p.center.normalized()
        if max(c.dot(d) for d in pent) > max(c.dot(d) for d in hexa):
            for li in p.loop_indices:
                cols[li * 4:li * 4 + 3] = dark
    attr.data.foreach_set("color_srgb", cols)
    selesai(ao=dict(jarak=0.02, kuat=0.35, occ=[rect_occ("z", 0.0, -0.5, 0.5, -0.5, 0.5)]), sudut=25)
    return "R29_BolaFutsal"


def s25_stopkontak():
    """Stopkontak sambungan (S25, foto: lampu merah): badan membulat putih, 3 lubang universal (cekung gelap, 2 pin, 2 klip
    arde), saklar rocker merah, pelindung kabel. Panjang X 0,3, tinggi Z 0,04, sisi atas berlubang."""
    kotak("badan", (0.3, 0.06, 0.038), (0, 0, 0.019), "plastik", "#f4f4f2", bev=0.008, seg=2)
    for k, x in enumerate((-0.1, -0.033, 0.034)):
        silinder(f"lubang-{k}", 0.017, 0.004, (x, 0, 0.0368), "plastik", "#3a3c40", seg=16)
        for s in (-1, 1):
            silinder(f"pin-{k}-{s}", 0.0028, 0.004, (x + s * 0.0095, 0, 0.0372), "plastik", "#0e0e0e", seg=8)
            kotak(f"arde-{k}-{s}", (0.006, 0.004, 0.003), (x, s * 0.0145, 0.0385), "logam", "#c8ccd0", bev=0.0)
    kotak("saklar-dasar", (0.03, 0.026, 0.004), (0.122, 0, 0.0385), "plastik", "#d9d9d6", bev=0.001)
    kotak("saklar", (0.024, 0.02, 0.008), (0.122, 0, 0.042), "cat-kilap", "#e53935", rot=(0, 0.25, 0), bev=0.002, seg=2)
    silinder("pelindung-kabel", 0.0065, 0.028, (-0.162, 0, 0.012), "plastik", "#1a1a1a", rot=(0, PI / 2, 0), seg=10, r2=0.0045)
    selesai(ao=dict(jarak=0.02, kuat=0.45, occ=[rect_occ("z", 0.0, -0.4, 0.4, -0.3, 0.3)]), sudut=40)
    return "R29_S25_Stopkontak"


def s27_saklar():
    """Saklar dinding ganda (S27): pelat 8 × 12 cm bervelk, 2 tombol rocker (satu ON miring), lis tepi. Asal = tengah pelat."""
    kotak("pelat", (0.08, 0.012, 0.12), (0, 0, 0), "plastik", "#f3f3f1", bev=0.004, seg=2)
    kotak("bingkai-dalam", (0.062, 0.003, 0.098), (0, 0.0065, 0), "plastik", "#e7e7e4", bev=0.0015)
    for k, (x, a) in enumerate(((-0.0155, 0.12), (0.0155, -0.12))):
        kotak(f"rocker-{k}", (0.027, 0.008, 0.088), (x, 0.01, 0), "plastik", "#f8f8f6", rot=(a, 0, 0), bev=0.003, seg=2)
        kotak(f"tanda-{k}", (0.006, 0.0015, 0.004), (x, 0.0142, 0.03), "plastik", "#9a9a96", bev=0.0)
    selesai(ao=dict(jarak=0.02, kuat=0.45, occ=[rect_occ("y", -0.006, -0.2, 0.2, -0.2, 0.2)]), sudut=40)
    return "R29_S27_Saklar"


# ---------------------------------------------------------------- langkah 9: ruang belakang (pintu dalam, WC, rak besi siku)
# Model WC & rak memakai KOORDINAT RUANG langsung (dipasang hadap π di titik 0): Blender X = x ruang, Blender Y = −z ruang.

def RZ(x, y, z):
    """Titik ruang (x, y tinggi, z) → koordinat Blender model berkoordinat-ruang."""
    return (x, -z, y)


def pintu_dalam_daun():
    """Daun pintu dalam (3 pintu belakang, foto 2/3/9): navy rata bervelk, jalur kaca sempit vertikal berlis aluminium di
    kedua muka, gagang tuas + kunci kedua muka, 3 engsel. Engsel di origin, daun ke +X (0,9), tebal ±2 cm, alas lantai."""
    W, Hh = 0.9, 2.05
    kotak_ab("daun", (0.0, -0.02, 0.008), (W, 0.02, Hh), "cat-kilap", NAVY, bev=0.003, seg=2)
    gx, gz = W * 0.75, 1.35
    for s in (-1, 1):
        kotak(f"kaca-{s}", (0.1, 0.002, 0.9), (gx, s * 0.0205, gz), "kaca", "#cfe3e8", bev=0.0)
        for nm, (sz, loc) in (("kiri", ((0.012, 0.006, 0.92), (gx - 0.056, s * 0.022, gz))), ("kanan", ((0.012, 0.006, 0.92), (gx + 0.056, s * 0.022, gz))),
                              ("atas", ((0.124, 0.006, 0.012), (gx, s * 0.022, gz + 0.456))), ("bawah", ((0.124, 0.006, 0.012), (gx, s * 0.022, gz - 0.456)))):
            kotak(f"lis-kaca-{nm}-{s}", sz, loc, "logam", "#b9bdc2", bev=0.0015)
        hx = W - 0.07  # gagang tuas mengarah ke sisi engsel + silinder kunci, di kedua muka
        silinder(f"gagang-ros-{s}", 0.022, 0.008, (hx, s * 0.024, 1.0), "krom", STAINLESS, rot=(PI / 2, 0, 0), seg=16, bev=0.002)
        silinder(f"gagang-leher-{s}", 0.008, 0.02, (hx, s * 0.033, 1.0), "krom", STAINLESS, rot=(PI / 2, 0, 0), seg=10)
        kotak(f"gagang-tuas-{s}", (0.11, 0.014, 0.018), (hx - 0.045, s * 0.042, 1.0), "krom", STAINLESS, bev=0.005, seg=2)
        silinder(f"kunci-{s}", 0.011, 0.006, (hx, s * 0.023, 0.92), "krom", "#d9b96a", rot=(PI / 2, 0, 0), seg=12)
    for k, z in enumerate((0.25, 1.05, 1.85)):
        silinder(f"engsel-{k}", 0.008, 0.09, (0.0, -0.024, z), "krom", STAINLESS, seg=10, bev=0.002)
    selesai(ao=dict(jarak=0.04, kuat=0.45))
    return "R29_PintuDalamDaun"


def pintu_dalam_kusen():
    """Kusen pintu dalam (bukaan 0,9 × 2,1, dinding tebal 0,15 di tengah z): lis bervelk dua muka + blok alas, lapis kepala."""
    X, HH, T = 0.45, 2.1, 0.075
    for side, (ya, yb) in (("a", (-T - 0.014, -T)), ("b", (T, T + 0.014))):
        for s in (-1, 1):
            kotak_ab(f"lis-{side}-{s}", (s * X, ya, 0.0), (s * (X + 0.07), yb, HH), "cat", "#d9dcdf", bev=0.004, seg=2)
            kotak_ab(f"lis-alas-{side}-{s}", (s * (X - 0.002), ya - 0.003 if side == "a" else ya, 0.0), (s * (X + 0.074), yb if side == "a" else yb + 0.003, 0.12),
                     "cat", "#c9ccd0", bev=0.003)
        kotak_ab(f"lis-atas-{side}", (-X - 0.07, ya, HH), (X + 0.07, yb, HH + 0.07), "cat", "#d9dcdf", bev=0.004, seg=2)
    kotak_ab("lapis-kepala", (-X, -T, HH - 0.012), (X, T, HH), "cat", "#d9dcdf", bev=0.002)
    occ = [rect_occ("y", -T, -1.5, -X - 0.07, -0.1, 3.0), rect_occ("y", -T, X + 0.07, 1.5, -0.1, 3.0),
           rect_occ("y", T, -1.5, -X - 0.07, -0.1, 3.0), rect_occ("y", T, X + 0.07, 1.5, -0.1, 3.0), rect_occ("z", 0.0, -1.5, 1.5, -1.5, 1.5)]
    selesai(ao=dict(jarak=0.1, kuat=0.5, occ=occ))
    return "R29_PintuDalamKusen"


def wc_set():
    """
    Isi WC (pojok tenggara, x 1,9–3,0 · z 4,95–6,0) [INFERENSI isi]: kloset duduk keramik (mangkuk lonjong, dudukan, tutup
    terbuka, tangki + tombol), bak air berubin + kran dinding + gayung, ember biru + gayung merah, saluran lantai krom,
    ubin dinding putih 20 × 20 cm setinggi 1,5 m (lajur biru) di dinding timur & belakang.
    """
    KER = "#f2f4f5"
    e = empty("kloset", RZ(2.45, 0.0, 5.62), (0, 0, 0))
    o = putar("mangkuk", [(0.0, 0.0), (0.11, 0.0), (0.115, 0.03), (0.12, 0.2), (0.16, 0.33), (0.18, 0.39), (0.175, 0.405), (0.15, 0.405),
                          (0.13, 0.36), (0.0, 0.3)], (0, 0, 0), "cat-kilap", KER, seg=20, parent=e)
    o.scale = (1.0, 1.28, 1.0)
    c = cincin("dudukan", 0.145, 0.018, (0, 0.0, 0.418), "cat-kilap", "#fbfbfb", seg=20, sseg=6, parent=e)
    c.scale = (1.0, 1.25, 0.45)
    t = silinder("tutup", 0.17, 0.012, (0, -0.215, 0.6), "cat-kilap", "#fbfbfb", rot=(-1.45, 0, 0), seg=20, parent=e)
    t.scale = (1.0, 1.22, 1.0)
    kotak("tangki", (0.38, 0.17, 0.36), (0, -0.3, 0.6), "cat-kilap", KER, bev=0.02, seg=2, parent=e)
    kotak("tangki-tutup", (0.4, 0.19, 0.03), (0, -0.3, 0.795), "cat-kilap", KER, bev=0.01, seg=2, parent=e)
    silinder("tombol", 0.022, 0.006, (0, -0.3, 0.812), "krom", STAINLESS, seg=14, parent=e)
    # bak air berubin di dinding timur
    x0, x1, z0, z1, h = 2.56, 2.985, 4.97, 5.28, 0.68
    for nm, (a, b) in (("depan", ((x0, 0, z0), (x1, h, z0 + 0.05))), ("belakang", ((x0, 0, z1 - 0.05), (x1, h, z1))),
                       ("sisi", ((x0, 0, z0), (x0 + 0.05, h, z1))), ("dinding", ((x1 - 0.03, 0, z0), (x1, h, z1)))):
        kotak_ab(f"bak-{nm}", RZ(*a), RZ(*b), "cat-kilap", "#dfe9ef", bev=0.006, seg=2)
    kotak_ab("bak-bibir", RZ(x0 - 0.01, h, z0 - 0.01), RZ(x1, h + 0.02, z0 + 0.06), "cat-kilap", "#f6f8f9", bev=0.006, seg=2)
    kotak_ab("air", RZ(x0 + 0.05, h - 0.12, z0 + 0.05), RZ(x1 - 0.03, h - 0.115, z1 - 0.05), "kaca", "#7fb8cf", bev=0.0)
    tabung("kran-pipa", [RZ(2.985, 0.95, 5.12), RZ(2.9, 0.95, 5.12), RZ(2.86, 0.9, 5.12), RZ(2.86, 0.84, 5.12)], 0.009, "krom", STAINLESS, sisi=8)
    silinder("kran-ros", 0.02, 0.01, RZ(2.98, 0.95, 5.12), "krom", STAINLESS, rot=(0, PI / 2, 0), seg=14)
    kotak("kran-putar", (0.05, 0.012, 0.012), RZ(2.9, 0.975, 5.12), "plastik", "#d32f2f", bev=0.003)
    putar("gayung-bak", [(0.0, 0.0), (0.05, 0.0), (0.065, 0.09), (0.062, 0.09), (0.047, 0.004), (0.0, 0.004)], RZ(2.72, h + 0.02, 5.12),
          "plastik", "#e85d9a", seg=14, tutup=False)
    tabung("gayung-bak-gagang", [RZ(2.785, h + 0.07, 5.12), RZ(2.86, h + 0.09, 5.12), RZ(2.93, h + 0.1, 5.12)], 0.012, "plastik", "#e85d9a", sisi=5)
    # ember + gayung, saluran lantai
    putar("ember", [(0.0, 0.0), (0.13, 0.0), (0.162, 0.3), (0.172, 0.3), (0.172, 0.318), (0.155, 0.318), (0.123, 0.012), (0.0, 0.012)],
          RZ(2.12, 0.0, 5.78), "plastik", "#2a7fd0", seg=20, tutup=False)
    putar("ember-air", [(0.0, 0.2), (0.152, 0.2), (0.0, 0.2)], RZ(2.12, 0.0, 5.78), "kaca", "#8cc4ea", seg=20)
    cincin("ember-pegangan", 0.168, 0.0035, RZ(2.12, 0.29, 5.78), "logam", "#b8bcc0", rot=(PI / 2 - 0.5, 0, 0.3), seg=16, sseg=4, busur=PI)
    putar("gayung", [(0.0, 0.0), (0.055, 0.0), (0.07, 0.1), (0.066, 0.1), (0.052, 0.004), (0.0, 0.004)], RZ(2.12, 0.318, 5.68), "plastik", "#e53935",
          seg=14, tutup=False)
    tabung("gayung-gagang", [RZ(2.12, 0.39, 5.615), RZ(2.12, 0.42, 5.53), RZ(2.12, 0.44, 5.45)], 0.012, "plastik", "#e53935", sisi=5)
    silinder("saluran", 0.05, 0.004, RZ(2.25, 0.0, 5.25), "krom", "#a9adb2", seg=16)
    for k in range(5):
        kotak(f"saluran-kisi-{k}", (0.07, 0.006, 0.002), RZ(2.25, 0.0045, 5.25 - 0.024 + k * 0.012), "plastik", "#2b2b2b", bev=0.0)
    # ubin dinding
    rng = ST["rng"]
    for i in range(5):
        for j in range(7):
            cz, cy = 4.97 + 0.1 + i * 0.2, 0.1 + j * 0.2 + 0.11
            if cz < 5.3 and cy < h + 0.05:
                continue  # di balik bak
            warna = "#5b8fc7" if j == 5 else "#f4f6f7"
            kotak(f"ubin-timur-{i}-{j}", (0.004, 0.194, 0.194), RZ(2.996, cy, cz), "cat-kilap", warna, bev=0.0, var=0.02 * rng.random())
    for i in range(5):
        for j in range(7):
            cx, cy = 1.98 + 0.1 + i * 0.2, 0.1 + j * 0.2 + 0.11
            warna = "#5b8fc7" if j == 5 else "#f4f6f7"
            kotak(f"ubin-belakang-{i}-{j}", (0.194, 0.004, 0.194), RZ(cx, cy, 5.996), "cat-kilap", warna, bev=0.0)
    occ = [rect_occ("z", 0.0, 1.8, 3.1, -6.1, -4.7), rect_occ("x", 3.0, -6.1, -4.7, 0.0, 2.0), rect_occ("y", -6.0, 1.8, 3.1, 0.0, 2.0)]
    selesai(ao=dict(jarak=0.12, kuat=0.55, occ=occ), sudut=40)
    return "R29_WcSet"


def rak_besi_siku():
    """
    Rak besi siku Ruang Ketiga (foto: rak besi siku hitam berlubang, boks bening tutup hijau "SPARE"): 4 tiang profil L
    dengan deret lubang, 4 papan rak berbibir + baut sudut, 6 boks bening bertutup hijau berlabel, 2 kardus.
    Koordinat ruang: rak tengah x −2,1, z 5,72 (sama dengan versi prosedural).
    """
    cx, cz, L, D = -2.1, 5.72, 1.5, 0.45
    HIT = "#2a2d31"
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = cx + sx * (L / 2 - 0.02), cz + sz * (D / 2 - 0.02)
            kotak(f"tiang-a-{sx}-{sz}", (0.04, 0.003, 1.86), RZ(x, 0.93, z + sz * 0.018), "besi", HIT, bev=0.0)
            kotak(f"tiang-b-{sx}-{sz}", (0.003, 0.04, 1.86), RZ(x + sx * 0.018, 0.93, z), "besi", HIT, bev=0.0)
            for k in range(16):
                y = 0.08 + k * 0.11
                kotak(f"lubang-{sx}-{sz}-{k}", (0.008, 0.0012, 0.022), RZ(x - sx * 0.004, y, z + sz * 0.0198), "plastik", "#0c0c0c", bev=0.0)
    for k, y in enumerate((0.03, 0.56, 1.11, 1.66)):
        kotak("papan-%d" % k, (L, D, 0.012), RZ(cx, y, cz), "besi", "#3a3f45", bev=0.002)
        for sz in (-1, 1):
            kotak(f"bibir-{k}-{sz}", (L, 0.003, 0.03), RZ(cx, y - 0.015, cz + sz * D / 2), "besi", "#3a3f45", bev=0.0)
        for sx in (-1, 1):
            for sz in (-1, 1):
                silinder(f"baut-{k}-{sx}-{sz}", 0.006, 0.006, RZ(cx + sx * (L / 2 - 0.02), y + 0.009, cz + sz * (D / 2 - 0.04)), "krom", "#9ea4aa", seg=6)
    for i, (x, y) in enumerate(((-2.55, 0.036), (-2.1, 0.036), (-2.5, 0.566), (-1.95, 0.566), (-2.35, 1.116), (-1.8, 1.666))):
        kotak(f"boks-{i}", (0.38, 0.3, 0.22), RZ(x, y + 0.11, cz), "kaca", "#e6f2f4", bev=0.012, seg=2)
        kotak(f"boks-isi-{i}", (0.33, 0.25, 0.1), RZ(x, y + 0.055, cz), "plastik", ["#2e7d32", "#c62828", "#f9a825", "#1565c0"][i % 4], bev=0.004)
        kotak(f"tutup-{i}", (0.4, 0.32, 0.025), RZ(x, y + 0.232, cz), "plastik", "#43a047", bev=0.006, seg=2)
        kotak(f"label-{i}", (0.12, 0.002, 0.04), RZ(x, y + 0.12, cz - 0.151), "cat", "#f6f3e8", bev=0.0)
    for i, (x, y) in enumerate(((-1.65, 0.036), (-2.6, 1.666))):
        kotak(f"kardus-{i}", (0.34, 0.3, 0.26), RZ(x, y + 0.13, cz), "cat", "#c49a62", bev=0.004)
    selesai(ao=dict(jarak=0.15, kuat=0.55, occ=[rect_occ("z", 0.0, -3.2, -0.9, -6.1, -5.2), rect_occ("y", -6.0, -3.2, -0.9, 0.0, 2.0)]), sudut=40)
    return "R29_RakBesiSiku"


# ---------------------------------------------------------------- daftar & ekspor

BUILDERS = {
    "s30-daun-pintu": s30_daun_pintu,
    "s30-kusen-pintu": s30_kusen_pintu,
    "s29-jendela-nako": s29_jendela_nako,
    "sekre-sofa-kulit": sofa_kulit,
    "sekre-proyektor": proyektor,
    "s09-lemari-arsip": s09_lemari_arsip,
    "s10-map-ordner": s10_map_ordner,
    "s22-matras-busa": s22_matras_busa,
    "sekre-umbai-permadani": umbai_permadani,
    "s23-bantal-duduk": s23_bantal_duduk,
    "s19-gitar-akustik": s19_gitar,  # menimpa GLB lama sekre_assets.py (dipakai GLB_ASET.S19, ikut ke tangan NPC)
    "s03-whiteboard": s03_whiteboard,
    "s06-piagam-bingkai": s06_piagam_bingkai,
    "s08-bendera-meja": s08_bendera_meja,
    "s21-sepatu-kets": s21_sepatu_kets,
    "s21-sandal-jepit": s21_sandal_jepit,
    "s21-pantofel": s21_pantofel,
    "s21-sandal-gunung": s21_sandal_gunung,
    "s18-gelas-kopi": s18_gelas_kopi,
    "s18-es-teh": s18_es_teh,
    "s20-tas-ransel-r29": s20_tas_ransel,
    "s12-spanduk": s12_spanduk,
    "s07-piala-cawan": s07_piala_cawan,
    "s07-piala-tiang": s07_piala_tiang,
    "s07-piala-mangkuk": s07_piala_mangkuk,
    "s24-lampu-tl": s24_lampu_tl,
    "sekre-ac-split": ac_split,
    "sekre-bola-futsal": bola_futsal,
    "s25-stopkontak": s25_stopkontak,
    "s27-saklar": s27_saklar,
    "sekre-pintu-dalam-daun": pintu_dalam_daun,
    "sekre-pintu-dalam-kusen": pintu_dalam_kusen,
    "sekre-wc": wc_set,
    "sekre-rak-belakang": rak_besi_siku,
}


def pratinjau(png, kamera, target, lens=35, res=(960, 720)):
    """Render Workbench (warna verteks + bayangan + cavity) untuk cek bentuk cepat."""
    sc = bpy.context.scene
    try:
        sc.render.engine = "BLENDER_WORKBENCH"
    except TypeError:
        pass
    sh = sc.display.shading
    sh.light = "STUDIO"
    sh.color_type = "VERTEX"
    sh.show_shadows = True
    sh.show_cavity = True
    sh.cavity_type = "BOTH"
    sh.show_specular_highlight = True
    cam = bpy.data.objects.new("pratinjau-kamera", bpy.data.cameras.new("pratinjau-kamera"))
    sc.collection.objects.link(cam)
    cam.location = kamera
    cam.rotation_euler = (Vector(target) - Vector(kamera)).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    cam.data.clip_start = 0.01
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = png
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)
    return png


def _ukuran(coll):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in coll.objects:
        if o.type != "MESH":
            continue
        for v in o.data.vertices:
            p = o.matrix_world @ v.co
            lo = Vector(map(min, lo, p))
            hi = Vector(map(max, hi, p))
    return [round(c, 3) for c in lo], [round(c, 3) for c in hi]


def build_one(stem, png=False):
    coll = fresh(f"R29_{stem}")
    coll.name = BUILDERS[stem]()
    lo, hi = _ukuran(coll)
    glb = os.path.join(REPO, "public", "models", "unri", f"{stem}.glb")
    meshes, tris, kb = EXPORT["export_collection"](coll.name, glb, ratios={})
    blend = os.path.join(HERE, f"{stem}.blend")
    bpy.context.preferences.filepaths.save_version = 0  # tanpa cadangan .blend1
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    out = {"aset": stem, "mesh": meshes, "segitiga": tris, "kb": kb, "min": lo, "max": hi}
    if png:
        c = Vector([(a + b) / 2 for a, b in zip(lo, hi)])
        size = max(b - a for a, b in zip(lo, hi))
        arah = (-0.9, -1.6, 0.6) if stem.startswith(("s29", "s30")) else (0.9, 1.6, 0.7)  # pintu/jendela: dari sisi ruang (−Y)
        cam = c + Vector(arah).normalized() * size * 1.9
        out["png"] = pratinjau(os.path.join(REPO, "renders", "r29a", "blender", f"{stem}.png"), cam, c)
    return out


def build(only=None, png=False):
    stems = [only] if isinstance(only, str) else (only or list(BUILDERS))
    return [build_one(s, png=png) for s in stems]
