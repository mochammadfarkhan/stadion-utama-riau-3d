"""
Unduhan Mixamo (FBX karakter + FBX animasi, "Without Skin" atau "With Skin") → aset game (kontrak di bawah).

PERINTAH KANONIK (argumen setelah "--", semua opsional):
  "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b --python-expr \
      "import runpy;print(runpy.run_path(r'<skrip ini>')['build']())" -- \
      --src assets-src/vendor/mixamo --out public/models/mixamo --atlas 512 --tris 5000 \
      --only semua|karakter|anim --hijab auto|off [--drop-fingers] [--tmp <folder sementara>]
  --src   folder (karakter/ + anim/ atau datar bercampur) atau .zip (diekstrak ke --tmp). Aset Mixamo asli
          TIDAK boleh masuk git.
  --out   folder keluaran (manifest lama digabung: entri karakter lain dipertahankan).
  --atlas sisi atlas (pangkat dua, dibulatkan ke bawah).   --tris anggaran segitiga body (hijab +1500).
  --only  semua | karakter | anim.   --hijab auto (varian hijab untuk g=w) | off.
  --drop-fingers  jari dilebur ke tangan dan tulangnya dibuang.   --tmp  induk folder sementara.
Skrip mencetak ringkasan pendek (satu baris per karakter + anim.glb) lalu daftar peringatan.

KONTRAK KELUARAN (OUT):
  manifest.json  {"version":1,"anim":"anim.glb","karakter":{id:{g,glb,hijab,tris,tinggi,pinggul}},"klip":{peran:{durasi,sumber}}}
  <id>.glb       SkinnedMesh "body" (1 atlas baseColor <= --atlas; MASK + doubleSided bila ada alpha) + simpul
                 "Armature" identitas, 65 tulang "mixamorig:*", Y-atas, menghadap +Z, meter, telapak y=0 (rest =
                 T-pose), maks 4 pengaruh ternormalisasi, tanpa animasi, tanpa morph target, <= 2 draw call
  <id>-hijab.glb hanya g=w: rambut dihapus + SkinnedMesh "hijab" (putih, tanpa tekstur; mixamo_hijab.py)
  anim.glb       kerangka sama, tanpa mesh, satu animasi per PERAN: rotasi semua tulang + translasi hanya Hips
                 (meter), tanpa skala, 30 fps. walk/run in place.

LANGKAH:
  1. collect/classify: kumpulkan .fbx (zip diekstrak), pilah karakter vs animasi (lihat heuristik H1).
  2. load_char: impor FBX, rapikan awalan mixamorigN:, aksesori berinduk joint diberi bobot penuh ke tulangnya
     (H6), shape key dibuang, transform diterapkan; orientasi (Hips→Head = +Z, jari kaki = -Y, kelipatan 90°),
     skala 10^k ke tinggi ±1,75 m, kaki z=0, Hips di sumbu.
  3. (varian hijab) add_hijab: hapus rambut (H5) + bangun mesh hijab.
  4. prep_mesh: perbaiki normal terbalik (H2), shade smooth, satu UV.
  5. decimate: bagi anggaran segitiga antar-mesh (H3), lalu join → "body".
  6. fix_weights: buang grup non-tulang, (jari → tangan), maks 4 pengaruh, normalisasi.
  7. build_atlas: semua material → satu atlas (sel pangkat dua, buddy-quadtree); per sel gambar diresampel,
     diperkecil berbobot mask cakupan UV, tepi pulau di-dilate, UV dipetakan ke dalam bingkai pad 2 px (H4).
  8. ekspor glTF + fix_char_glb (material kontrak, MASK → doubleSided, tanpa extras/morph) + check_char_glb.
  9. convert_anims: per peran (nama berkas → PERAN, duplikat "(1)" diabaikan) sampel tiap 1/30 s ke kerangka
     T-pose karakter rujukan; root motion walk/run dibuang (H7); ekspor + fix_anim_glb.

HEURISTIK (tiap kali menyala mencetak satu baris "PERINGATAN: ..."):
  H1 klasifikasi: FBX tanpa geometri = anim. Bermesh ("With Skin", setelan bawaan Mixamo): folder anim* → anim
     ("klasifikasi lewat folder"); id di GENDER → karakter; nama = peran Mixamo → anim ("lewat nama");
     >= ANIM_CURVES_MIN AnimationCurve → anim ("lewat isi"); selain itu karakter.
  H2 normal: hanya pulau TERTUTUP yang dibalik bila > 60 % luasnya tidak setuju dengan hitung ulang ("dibalik");
     permukaan terbuka yang menghadap sisi cekung tidak disentuh ("TIDAK dibalik").
  H3 decimate: mesh < SMALL_MESH utuh bila totalnya <= 25 % anggaran (selain itu ikut, "jatah decimate
     dipangkas"); kartu alpha (rambut/bulu mata/alis) dapat jatah minimal separuh, total <= 35 % ("dipangkas");
     mesh terbesar dijaga >= 50 % anggaran ("jatah badan dinaikkan"); badan < 50 % atau total > anggaran → peringatan.
  H4 alpha: MASK hanya dari material/gambar bernama hair|lash|brow yang texel tercakup UV-nya transparan;
     material lain beralpha dipaksa opak, texel transparannya diisi warna tetangga ("alpha dipaksa 1").
  H5 rambut (hijab): faset ber-material "hair" dihapus; mesh bernama rambut (Ponytail, braid, ...) dihapus utuh
     ("rambut dihapus lewat NAMA OBJEK"); tak ada sama sekali → varian hijab tidak dibuat ("varian hijab gagal").
  H6 aksesori berinduk joint (parent_type BONE) → vertex group penuh ke tulang itu ("berinduk joint").
  H7 root motion: walk/run dengan pergeseran Hips horizontal > 0,1 m dari frame pertama ke terakhir → drift
     linier dikurangi ("root motion X m dibuang"). Klip lain tidak disentuh.
  Lain: id tak ada di GENDER → p; tinggi di luar 1,4-2,1 m; UV di luar 0-1 (fract/dijepit); shape key dibuang;
     rest anim = frame 0 bila tak ada FBX karakter.
Koordinat Blender: +Z atas, karakter menghadap -Y (= +Z glTF), +X = kiri karakter.
"""
import argparse
import importlib.util
import json
import math
import os
import re
import shutil
import struct
import sys
import tempfile
import zipfile

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))

PREFIX = 'mixamorig:'
SIDES = ('Left', 'Right')
FINGERS = ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky')


def _bone_list():
    b = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTop_End']
    for s in SIDES:
        b += [s + n for n in ('Shoulder', 'Arm', 'ForeArm', 'Hand')]
        b += [f'{s}Hand{f}{i}' for f in FINGERS for i in range(1, 5)]
    for s in SIDES:
        b += [s + n for n in ('UpLeg', 'Leg', 'Foot', 'ToeBase', 'Toe_End')]
    return [PREFIX + x for x in b]


BONES = _bone_list()  # 65
FINGER_RE = re.compile(r'^mixamorig:(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)\d$')
HIPS = PREFIX + 'Hips'

ROLE = {'breathingidle': 'idle', 'unarmedwalkforward': 'walk', 'unarmedrunforward': 'run',
        'sittingidle': 'sitChair', 'sitting': 'sitFloor', 'typing': 'typing', 'talking': 'talk',
        'drinking': 'drink', 'guitarplaying': 'guitar', 'laying': 'lie', 'sittingtalking': 'sitTalk',
        'writing': 'write'}
GENDER = {**{k: 'p' for k in ('james', 'remy', 'aj', 'abe', 'leonard', 'romero', 'racer')},
          **{k: 'w' for k in ('louise', 'megan', 'kate', 'amy', 'claire', 'olivia', 'kaya', 'jolleen')},
          # karakter KITA yang diunggah ke Mixamo (auto-rig; assets-src/blender/karakter/tpose_export.py)
          'pria1': 'p', 'pria2': 'p', 'pria3': 'p', 'pria4': 'p', 'wanita1': 'w', 'wanita2': 'w', 'wanita3': 'w'}
ALPHA_HINT = re.compile(r'hair|lash|brow', re.I)
SMALL_MESH = 300   # mesh di bawah ini (mata, bulu mata, alis) tidak di-decimate
FPS = 30
IN_PLACE = ('walk', 'run')  # klip yang root motion horizontalnya dibuang
DRIFT_MAX = 0.1             # m

WARN = []


def warn(msg):
    WARN.append(msg)
    print('PERINGATAN:', msg)


# ---------------------------------------------------------------- util Blender

def call_op(op, **kw):
    """Panggil operator hanya dengan properti yang ada di RNA (nama enum dicek); sisanya dilewati."""
    props = {p.identifier: p for p in op.get_rna_type().properties if p.identifier != 'rna_type'}
    use = {}
    for k, v in kw.items():
        p = props.get(k)
        if p is None:
            continue
        if p.type == 'ENUM' and not p.is_enum_flag:
            ids = [e.identifier for e in p.enum_items]
            if ids and v not in ids:
                continue
        use[k] = v
    return op(**use)


def wipe():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.images, bpy.data.actions,
                 bpy.data.textures, bpy.data.cameras, bpy.data.lights, bpy.data.node_groups):
        for d in list(coll):
            try:
                coll.remove(d)
            except Exception:
                pass


def import_fbx(path):
    before = set(bpy.data.objects)
    call_op(bpy.ops.import_scene.fbx, filepath=path, global_scale=1.0, bake_space_transform=False, use_anim=True,
            anim_offset=1.0, ignore_leaf_bones=False, force_connect_children=False,
            automatic_bone_orientation=False, primary_bone_axis='Y', secondary_bone_axis='X',
            use_prepost_rot=True, use_manual_orientation=False, axis_forward='-Z', axis_up='Y',
            use_custom_normals=False, use_image_search=True, colors_type='NONE')
    return [o for o in bpy.data.objects if o not in before]


def select_only(objs, active=None):
    for o in bpy.context.view_layer.objects:
        if o is not None:
            o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


def apply_tf(objs):
    select_only(objs)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def pick_armature(objs):
    arms = [o for o in objs if o.type == 'ARMATURE']
    if not arms:
        return None
    return max(arms, key=lambda a: (any(b.name.endswith('Hips') for b in a.data.bones), len(a.data.bones)))


def fix_prefix(arm):
    """mixamorig1:/mixamorig2: (unduhan ganda) → mixamorig: (vertex group ikut berganti nama)."""
    n = 0
    for b in arm.data.bones:
        new = re.sub(r'^mixamorig\d+:', PREFIX, b.name)
        if new != b.name:
            b.name = new
            n += 1
    if n:
        warn(f'{n} tulang berawalan mixamorigN: diganti mixamorig:')


def tri_count(o):
    o.data.calc_loop_triangles()
    return len(o.data.loop_triangles)


def verts_np(o):
    co = np.empty(len(o.data.vertices) * 3, np.float64)
    o.data.vertices.foreach_get('co', co)
    return co.reshape(-1, 3)


def rot3(m):
    return m.to_3x3().normalized()


# ---------------------------------------------------------------- berkas masukan

def role_of(path):
    stem = re.sub(r'\s*\(\d+\)$', '', os.path.splitext(os.path.basename(path))[0])
    key = re.sub(r'[^a-z]', '', stem.lower())
    if key in ROLE:
        return ROLE[key]
    words = [w for w in re.split(r'[^A-Za-z0-9]+', stem) if w]
    return (words[0].lower() + ''.join(w[:1].upper() + w[1:].lower() for w in words[1:])) if words else 'klip'


def char_id(path):
    stem = re.sub(r'\s*\(\d+\)$', '', os.path.splitext(os.path.basename(path))[0])
    return re.sub(r'[^a-z0-9]', '', stem.lower()) or 'karakter'


def name_order(p):
    """Urutan nama: "Sitting Idle.fbx" sebelum "Sitting Idle (1).fbx"."""
    stem = os.path.splitext(os.path.basename(p))[0]
    m = re.search(r'\s*\((\d+)\)$', stem)
    return (stem[:m.start()] if m else stem).lower(), int(m.group(1)) if m else 0


def fbx_scan(path):
    """(ada geometri?, jumlah AnimationCurve) dari isi berkas tanpa impor. FBX biner: nama rekaman node diawali
    byte panjang (b'\\x08Geometry', b'\\x0eAnimationCurve' — AnimationCurveNode berpanjang 0x12, tidak ikut);
    FBX ASCII: baris 'Geometry:' / 'AnimationCurve:'."""
    with open(path, 'rb') as f:
        data = f.read()
    if data.startswith(b'Kaydara FBX Binary'):
        return b'\x08Geometry' in data, data.count(b'\x0eAnimationCurve')
    return (re.search(rb'^\s*Geometry:', data, re.M) is not None,
            len(re.findall(rb'^\s*AnimationCurve:', data, re.M)))


def fbx_has_mesh(path):
    return fbx_scan(path)[0]


ANIM_CURVES_MIN = 60  # FBX animasi Mixamo: ±3 kurva x 65 tulang x 3 kanal; karakter T-pose: 0 / sedikit


def classify(p):
    """'anim' atau 'char'. Mixamo "With Skin" (setelan bawaan unduhan) membawa mesh di FBX animasi, jadi geometri
    saja tidak cukup. Urutan: tanpa geometri = anim; folder anim* = anim; id di GENDER = karakter; nama berkas =
    peran Mixamo (ROLE) = anim; banyak AnimationCurve = anim; selain itu karakter."""
    mesh, curves = fbx_scan(p)
    if not mesh:
        return 'anim'
    base = os.path.basename(p)
    if any(part.lower().startswith('anim') for part in os.path.normpath(p).split(os.sep)[-3:-1]):
        warn(f'{base}: FBX bermesh di folder anim* → dianggap animasi "With Skin" (klasifikasi lewat folder)')
        return 'anim'
    if char_id(p) in GENDER:
        return 'char'
    key = re.sub(r'[^a-z]', '', name_order(p)[0])
    if key in ROLE:
        warn(f'{base}: FBX bermesh bernama peran Mixamo "{ROLE[key]}" → dianggap animasi "With Skin" '
             f'(klasifikasi lewat nama)')
        return 'anim'
    if curves >= ANIM_CURVES_MIN:
        warn(f'{base}: FBX bermesh dengan {curves} AnimationCurve → dianggap animasi "With Skin" '
             f'(klasifikasi lewat isi; ganti nama/folder bila ini karakter)')
        return 'anim'
    return 'char'


def collect(src, tmp):
    """Semua .fbx di src (rekursif), .zip diekstrak ke tmp. Kembalikan (karakter[], anim[])."""
    roots = []
    if os.path.isfile(src) and src.lower().endswith('.zip'):
        zips, roots = [src], []
    else:
        zips, roots = [], [src]
        for dp, _, fs in os.walk(src):
            zips += [os.path.join(dp, f) for f in fs if f.lower().endswith('.zip')]
    for z in sorted(zips):
        dst = os.path.join(tmp, 'zip_' + re.sub(r'[^A-Za-z0-9]+', '_', os.path.splitext(os.path.basename(z))[0]))
        os.makedirs(dst, exist_ok=True)
        with zipfile.ZipFile(z) as zf:
            for m in zf.infolist():
                target = os.path.abspath(os.path.join(dst, m.filename))
                if target.startswith(os.path.abspath(dst) + os.sep):  # tolak path keluar folder
                    zf.extract(m, dst)
        roots.append(dst)
    if not os.path.exists(src):
        warn(f'--src {src} tidak ada')
    files = []
    for r in roots:
        for dp, _, fs in os.walk(r):
            for f in fs:
                if not f.lower().endswith('.fbx'):
                    continue
                p = os.path.join(dp, f)
                try:
                    with open(p, 'rb') as fh:
                        head = fh.read(18)
                except OSError:
                    head = b''
                if head != b'Kaydara FBX Binary':  # importer Blender hanya FBX biner (unduhan Mixamo = biner)
                    warn(f'{f}: bukan FBX biner (0 byte/rusak/ASCII) → dilewati')
                    continue
                files.append(p)
    if not files:
        warn(f'tidak ada FBX terbaca di --src {src}')
    chars, anims = [], []
    for p in sorted(files, key=name_order):
        (anims if classify(p) == 'anim' else chars).append(p)
    return chars, anims


# ---------------------------------------------------------------- karakter: impor + normalisasi

def axis_rot_to_z(v):
    """Rotasi kelipatan 90° yang memetakan sumbu dominan v ke +Z."""
    i = max(range(3), key=lambda k: abs(v[k]))
    s = 1 if v[i] > 0 else -1
    if i == 2:
        return Matrix.Identity(4) if s > 0 else Matrix.Rotation(math.pi, 4, 'X')
    if i == 1:
        return Matrix.Rotation(s * math.pi / 2, 4, 'X')
    return Matrix.Rotation(-s * math.pi / 2, 4, 'Y')


HAIR_SWATCH = [(0.87, 0.66, 0.39), (0.89, 0.72, 0.49), (0.93, 0.81, 0.66)]  # kotak palet rambut pirang Orang


def split_hair_by_palette(ob, meshes):
    mat = ob.data.materials[0]
    img = next((n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and n.image.size[0] > 0), None) if mat and mat.node_tree else None
    if img is None:
        return
    w, h = img.size
    px = np.array(img.pixels[:]).reshape(h, w, 4)
    me = ob.data
    uv = me.uv_layers[0].data
    zs = np.array([(ob.matrix_world @ v.co).z for v in me.vertices])
    top, bot = zs.max(), zs.min()
    pilih = []
    for p in me.polygons:
        z = np.mean([zs[i] for i in p.vertices])
        if z < top - 0.163 * (top - bot):
            continue
        u = np.mean([uv[l].uv[0] for l in p.loop_indices])
        v = np.mean([uv[l].uv[1] for l in p.loop_indices])
        c = tuple(round(float(x), 2) for x in px[min(h - 1, int(v * h)), min(w - 1, int(u * w))][:3])
        if c in HAIR_SWATCH:
            pilih.append(p.index)
    sel = len(pilih)
    if not sel:
        return
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(ob.data)
    bm.faces.ensure_lookup_table()
    for f in bm.faces:
        f.select = False
    for i in pilih:
        bm.faces[i].select = True
    bm.select_flush_mode()
    bmesh.update_edit_mesh(ob.data)
    bpy.ops.mesh.separate(type='SELECTED')
    bpy.ops.object.mode_set(mode='OBJECT')
    old = ob.name
    ob.name = ob.data.name = 'body_' + old.replace('hair_', '')
    for o in bpy.context.selected_objects:
        if o is not ob:
            o.name = o.data.name = old  # nama lama ('hair_<id>') tetap di rambut
            m = mat.copy()
            m.name = 'hair'
            o.data.materials[0] = m
            meshes.append(o)
    warn(f'{ob.name}: rambut menyatu dipisah lewat palet ({sel} segitiga)')


def load_char(path):
    """Impor FBX karakter → armature + mesh, transform diterapkan: meter, Z-atas, menghadap -Y, kaki z=0."""
    wipe()
    objs = import_fbx(path)
    arm = pick_armature(objs)
    if arm is None:
        raise RuntimeError(f'{os.path.basename(path)}: tidak ada armature')
    fix_prefix(arm)

    def deforms(o):
        return o.parent == arm or any(m.type == 'ARMATURE' and m.object == arm for m in o.modifiers)
    meshes = [o for o in objs if o.type == 'MESH' and deforms(o)]
    if not meshes:
        meshes = [o for o in objs if o.type == 'MESH']
        if meshes:
            warn(f'{os.path.basename(path)}: mesh tidak terikat armature; dipakai semua mesh')
    if not meshes:
        raise RuntimeError(f'{os.path.basename(path)}: tidak ada mesh')
    bpy.context.view_layer.update()
    # Mixamo menyatukan mesh yang berbagi material: rambut yang digabung ke badan ("hair_<id>" berisi seluruh badan)
    # dipisah lagi lewat warna palet UV (kotak rambut pirang Orang) di kepala, jadi objek "hair_<id>" ber-material 'hair'.
    for o in list(meshes):
        if o.name.startswith('hair_') and len(o.data.polygons) > 1000 and len(o.data.materials) == 1:
            split_hair_by_palette(o, meshes)
    # mesh rambut terpisah (nama objek memuat 'hair') yang berbagi material dengan badan: beri salinan material
    # bernama 'hair' supaya konsolidasi material tidak melebur rambut ke badan dan add_hijab bisa menghapusnya
    for o in meshes:
        if 'hair' in o.name.lower() and len(meshes) > 1:
            for i, m in enumerate(o.data.materials):
                if m is not None and 'hair' not in m.name.lower():
                    c = m.copy()
                    c.name = 'hair'
                    o.data.materials[i] = c
    # gambar tak terbaca (FBX Mixamo merujuk berkas luar untuk material kedua): pakai gambar kembar yang terbaca
    good = {re.sub(r'\.\d+$', '', i.name): i for i in bpy.data.images if i.size[0] > 0 and i.size[1] > 0}
    for o in meshes:
        for m in o.data.materials:
            for n in (m.node_tree.nodes if m and m.node_tree else []):
                if n.type == 'TEX_IMAGE' and n.image and (n.image.size[0] == 0 or n.image.size[1] == 0):
                    alt = good.get(re.sub(r'\.\d+$', '', n.image.name))
                    if alt is not None:
                        warn(f'{n.image.name} tak terbaca → dipakai {alt.name}')
                        n.image = alt
    # aksesori kaku berinduk joint (kacamata, topi): importer memasang parent_type BONE tanpa vertex group;
    # tanpa ini fix_weights memberi semua verteksnya ke Hips. Ganti dengan grup penuh ke tulang induknya.
    for o in meshes:
        if o.parent == arm and o.parent_type == 'BONE' and o.parent_bone:
            bn = re.sub(r'^mixamorig\d+:', PREFIX, o.parent_bone)
            for vg in list(o.vertex_groups):
                o.vertex_groups.remove(vg)
            vg = o.vertex_groups.new(name=bn)
            vg.add(range(len(o.data.vertices)), 1.0, 'REPLACE')
            if not any(md.type == 'ARMATURE' for md in o.modifiers):
                o.modifiers.new('Armature', 'ARMATURE').object = arm
            warn(f'{o.name}: berinduk joint {bn} → bobot penuh ke {bn}')
    keep = [arm] + meshes
    for o in keep:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    for o in objs:
        if o not in keep:
            bpy.data.objects.remove(o, do_unlink=True)
    for o in keep:
        o.animation_data_clear()  # GLB karakter tanpa animasi: action bawaan (bila ada) dibuang
    for m in meshes:  # shape key (blendshape wajah) dibuang sebelum join: GLB tanpa morph target
        if m.data.shape_keys:
            nk = len(m.data.shape_keys.key_blocks)
            m.active_shape_key_index = 0
            m.shape_key_clear()
            warn(f'{m.name}: {nk} shape key dibuang (basis dipakai)')
    arm.data.pose_position = 'REST'
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
        pb.rotation_mode = 'QUATERNION'
    apply_tf(keep)

    # orientasi: Hips→Head ke +Z, jari kaki ke -Y
    def head(n):
        b = arm.data.bones.get(PREFIX + n)
        return b.head_local.copy() if b else None
    hips, top = head('Hips'), head('Head') or head('Neck')
    R = axis_rot_to_z(top - hips) if hips is not None and top is not None else Matrix.Identity(4)
    fwd = Vector((0, 0, 0))
    for s in SIDES:
        a, b = head(s + 'Foot'), head(s + 'ToeBase')
        if a is not None and b is not None:
            fwd += b - a
    fwd = R.to_3x3() @ fwd
    if fwd.xy.length > 1e-6:
        phi = math.atan2(fwd.y, fwd.x)
        a = round((-math.pi / 2 - phi) / (math.pi / 2)) * (math.pi / 2)
        R = Matrix.Rotation(a, 4, 'Z') @ R
    else:
        warn(f'{os.path.basename(path)}: arah hadap tak terdeteksi (tulang kaki tidak ada)')
    pts = np.vstack([verts_np(m) for m in meshes]) @ np.array(R.to_3x3()).T
    h = float(pts[:, 2].max() - pts[:, 2].min())
    k = round(math.log10(1.75 / h)) if h > 0 else 0
    f = 10.0 ** k
    if not 1.4 <= h * f <= 2.1:
        warn(f'{os.path.basename(path)}: tinggi {h * f:.2f} m di luar 1,4-2,1')
    hp = f * (R.to_3x3() @ hips) if hips is not None else Vector((0, 0, 0))
    T = Matrix.Translation((-hp.x, -hp.y, -f * float(pts[:, 2].min())))
    N = T @ Matrix.Scale(f, 4) @ R
    for o in keep:
        o.matrix_world = N @ o.matrix_world
    apply_tf(keep)
    arm.data.pose_position = 'POSE'
    arm.name = arm.data.name = 'Armature'
    for m in meshes:
        m.parent = arm
        m.matrix_parent_inverse = Matrix.Identity(4)
        mods = [md for md in m.modifiers if md.type == 'ARMATURE']
        if not mods:
            mods = [m.modifiers.new('Armature', 'ARMATURE')]
        mods[0].object = arm
        for md in mods[1:]:
            m.modifiers.remove(md)
    zs = np.concatenate([verts_np(m)[:, 2] for m in meshes])
    info = {'R_fix': R, 'f': f, 'tinggi': float(zs.max() - zs.min()),
            'pinggul': arm.data.bones[HIPS].head_local.z if HIPS in arm.data.bones else 0.0,
            'rest': {b.name: b.matrix_local.copy() for b in arm.data.bones},
            'len': {b.name: b.length for b in arm.data.bones},
            'parent': {b.name: (b.parent.name if b.parent else None) for b in arm.data.bones}}
    return arm, meshes, info


# ---------------------------------------------------------------- karakter: geometri, bobot, atlas

def mesh_islands(bm):
    """Pulau faset tersambung lewat tepi: [(faset[], tertutup?)]. Tertutup = tak ada tepi batas/non-manifold."""
    seen, out = set(), []
    for f0 in bm.faces:
        if f0.index in seen:
            continue
        stack, isl = [f0], []
        seen.add(f0.index)
        while stack:
            f = stack.pop()
            isl.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g.index not in seen:
                        seen.add(g.index)
                        stack.append(g)
        closed = all(len(e.link_faces) == 2 for f in isl for e in f.edges)
        out.append((isl, closed))
    return out


def fix_inward(o):
    """Normal terbalik (game memakai FrontSide). Hanya PULAU TERTUTUP (manifold) yang diperiksa: di sana
    recalc_face_normals pasti mengarah ke luar. Permukaan terbuka (kartu rambut/bulu mata, rongga mulut, sisi dalam
    kain) dibiarkan: recalc mengarahkannya ke sisi cembung, yang belum tentu depan. Pulau dibalik bila > 60 %
    luasnya tidak setuju dengan hitungan ulang."""
    import bmesh
    me = o.data
    if not me.polygons:
        return
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.index_update()
    flip_area, tot, open_dis = 0.0, 0.0, 0.0
    for isl, closed in mesh_islands(bm):
        area = [f.calc_area() for f in isl]
        a_isl = sum(area) or 1e-12
        tot += a_isl
        before = [f.normal.copy() for f in isl]
        bmesh.ops.recalc_face_normals(bm, faces=isl)
        changed = [f for f, n0 in zip(isl, before) if f.normal.dot(n0) < 0]
        dis = sum(a for f, n0, a in zip(isl, before, area) if f.normal.dot(n0) < 0) / a_isl
        if closed and dis > 0.6:
            flip_area += a_isl  # hasil hitung ulang dipakai (konsisten ke luar)
            continue
        if changed:
            bmesh.ops.reverse_faces(bm, faces=changed)  # pulihkan arah asli
        if not closed:
            open_dis += dis * a_isl
    if flip_area:
        bm.to_mesh(me)
        me.update()
        warn(f'{o.name}: pulau tertutup {flip_area / tot:.0%} luas bernormal ke dalam → dibalik')
    if tot and open_dis / tot > 0.6:
        warn(f'{o.name}: permukaan terbuka menghadap sisi cekung → TIDAK dibalik (kartu rambut/kain; '
             f'bila material ini opak dan tampak bolong di game, balik normalnya di sumber)')
    bm.free()


def prep_mesh(o):
    fix_inward(o)
    me = o.data
    try:
        me.shade_smooth()
    except AttributeError:
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    if not me.uv_layers:
        me.uv_layers.new(name='UVMap')
        warn(f'{o.name}: tanpa UV')
    act = me.uv_layers.active or me.uv_layers[0]
    for uv in [u for u in me.uv_layers if u != act]:
        me.uv_layers.remove(uv)
    me.uv_layers[0].name = 'UVMap'


def apply_decimate(o, ratio):
    md = o.modifiers.new('dec', 'DECIMATE')
    md.decimate_type = 'COLLAPSE'
    md.ratio = max(0.01, min(1.0, ratio))
    try:
        md.use_collapse_triangulate = True
        md.use_symmetry = True
        md.symmetry_axis = 'X'
    except Exception:
        pass
    with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]):
        bpy.ops.object.modifier_move_to_index(modifier=md.name, index=0)
        bpy.ops.object.modifier_apply(modifier=md.name)


SMALL_SHARE = 0.25   # mesh kecil (< SMALL_MESH) dibiarkan utuh hanya bila totalnya <= 25 % anggaran
FLOOR_SHARE = 0.35   # total jatah minimal kartu alpha (rambut/bulu mata) <= 35 % anggaran tersisa
MAIN_SHARE = 0.5     # mesh terbesar (badan) dijaga >= 50 % anggaran


def is_alpha_mesh(o):
    return bool(ALPHA_HINT.search(o.name) or any(m and ALPHA_HINT.search(m.name) for m in o.data.materials))


def _solve_ratio(cur, floor, target):
    """r sehingga Σ max(floor, r·cur) ≈ target (bisection; floor <= cur)."""
    lo, hi = 0.0, 1.0
    for _ in range(40):
        r = (lo + hi) / 2
        if sum(max(floor[k], r * cur[k]) for k in cur) > target:
            hi = r
        else:
            lo = r
    return lo


def decimate(meshes, budget):
    """Bagi anggaran segitiga: mesh kecil utuh (bila muat), kartu alpha (nama rambut/bulu mata/alis) dapat jatah
    minimal separuh asli (total dibatasi FLOOR_SHARE), sisanya diperkecil dengan rasio sama, dengan mesh terbesar
    dijaga >= MAIN_SHARE anggaran. Sampai 4 lintasan karena decimate COLLAPSE tidak tepat jumlah."""
    cnt = {o.name: tri_count(o) for o in meshes}
    if sum(cnt.values()) <= budget:
        return cnt
    main = max(meshes, key=lambda o: cnt[o.name])
    small = [o for o in meshes if cnt[o.name] < SMALL_MESH and o is not main]
    if sum(cnt[o.name] for o in small) > SMALL_SHARE * budget:
        warn(f'{len(small)} mesh kecil berjumlah {sum(cnt[o.name] for o in small)} segitiga > '
             f'{SMALL_SHARE:.0%} anggaran → ikut di-decimate (jatah decimate dipangkas)')
        small = []
    pool = [o for o in meshes if o not in small]
    hint = {o.name: is_alpha_mesh(o) for o in pool}
    told = set()
    for it in range(4):
        cur = {o.name: tri_count(o) for o in meshes}
        if sum(cur.values()) <= budget:
            break
        target = (budget - sum(cur[o.name] for o in small)) * (1.0 if it == 0 else 0.97 ** it)
        pc = {o.name: cur[o.name] for o in pool}
        # kartu alpha sedang (< 2000) disisakan minimal separuh aslinya agar helai tidak bolong
        floor = {k: (min(pc[k], max(SMALL_MESH, cnt[k] // 2)) if hint[k] and cnt[k] < 2000 else 0) for k in pc}
        fsum = sum(floor.values())
        if fsum > FLOOR_SHARE * target:
            s = FLOOR_SHARE * target / fsum
            floor = {k: v * s for k, v in floor.items()}
            if 'floor' not in told:
                told.add('floor')
                warn(f'jatah minimal kartu alpha {fsum} segitiga > {FLOOR_SHARE:.0%} anggaran → dipangkas x{s:.2f}')
        r = _solve_ratio(pc, floor, target)
        want = {k: max(floor[k], r * pc[k]) for k in pc}
        mk = main.name
        if main in pool and want[mk] < MAIN_SHARE * target <= pc[mk]:
            want[mk] = MAIN_SHARE * target  # badan dijaga; mesh lain berbagi sisa
            rest = {k: pc[k] for k in pc if k != mk}
            fl = {k: floor[k] for k in rest}
            if rest:
                r2 = _solve_ratio(rest, fl, target - want[mk])
                want.update({k: max(fl[k], r2 * rest[k]) for k in rest})
            if 'main' not in told:
                told.add('main')
                warn(f'{mk}: jatah badan dinaikkan ke {MAIN_SHARE:.0%} anggaran, mesh lain dipangkas '
                     f'(jatah decimate dipangkas)')
        for o in pool:
            rr = want[o.name] / max(1, pc[o.name])
            if rr < 0.999:
                apply_decimate(o, rr)
    cur = {o.name: tri_count(o) for o in meshes}
    if cur[main.name] < MAIN_SHARE * budget * 0.9 and cnt[main.name] >= MAIN_SHARE * budget:
        warn(f'{main.name}: hanya {cur[main.name]} segitiga setelah decimate (< {MAIN_SHARE:.0%} dari {budget})')
    if sum(cur.values()) > budget:
        warn(f'decimate: {sum(cur.values())} segitiga > anggaran {budget}')
    return cnt


def join(meshes, name):
    main = max(meshes, key=lambda o: len(o.data.polygons))
    if len(meshes) > 1:
        select_only(meshes, main)
        with bpy.context.temp_override(active_object=main, object=main, selected_objects=meshes,
                                       selected_editable_objects=meshes):
            bpy.ops.object.join()
    main.name = main.data.name = name
    return main


def fix_weights(o, bones, drop_fingers):
    """Buang grup non-tulang, (opsional) jari → tangan, maks 4 pengaruh, bobot dinormalisasi."""
    bones = set(bones)
    idx2name = {vg.index: vg.name for vg in o.vertex_groups}
    per_v = []
    zero = 0
    for v in o.data.vertices:
        d = {}
        for g in v.groups:
            n = idx2name.get(g.group)
            if n is None or g.weight <= 0:
                continue
            if drop_fingers and FINGER_RE.match(n):
                n = PREFIX + FINGER_RE.match(n).group(1) + 'Hand'
            if n in bones:
                d[n] = d.get(n, 0.0) + g.weight
        top = sorted(d.items(), key=lambda kv: -kv[1])[:4]
        s = sum(w for _, w in top)
        if s <= 0:
            zero += 1
            top, s = [(HIPS, 1.0)], 1.0
        per_v.append([(n, w / s) for n, w in top])
    for vg in list(o.vertex_groups):
        o.vertex_groups.remove(vg)
    groups = {}
    for vi, lst in enumerate(per_v):
        for n, w in lst:
            vg = groups.get(n) or groups.setdefault(n, o.vertex_groups.new(name=n))
            vg.add([vi], w, 'REPLACE')
    if zero:
        warn(f'{o.name}: {zero} vertex tanpa bobot → Hips')


def drop_finger_bones(arm):
    select_only([arm])
    bpy.ops.object.mode_set(mode='EDIT')
    for eb in [e for e in arm.data.edit_bones if FINGER_RE.match(e.name)]:
        arm.data.edit_bones.remove(eb)
    bpy.ops.object.mode_set(mode='OBJECT')


def upstream_image(sock, out_name=None, depth=0):
    if depth > 8 or not sock.is_linked:
        return None
    for ln in sock.links:
        n = ln.from_node
        if n.type == 'TEX_IMAGE' and n.image and (out_name is None or ln.from_socket.name == out_name):
            return n.image
        for s in n.inputs:
            r = upstream_image(s, out_name, depth + 1)
            if r:
                return r
    return None


def mat_info(mat):
    """(gambar baseColor atau None, warna linear RGBA, kandidat alpha)."""
    if mat is None:
        return None, (0.8, 0.8, 0.8, 1.0), False
    col = tuple(mat.diffuse_color)
    if not (mat.use_nodes and mat.node_tree):
        return None, col, False
    bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is None:
        img = next((n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image), None)
        return img, col, False
    bc = bsdf.inputs.get('Base Color') or bsdf.inputs[0]
    img = upstream_image(bc)
    if not bc.is_linked:
        col = tuple(bc.default_value)
    al = bsdf.inputs.get('Alpha')
    alpha = bool(al is not None and upstream_image(al, 'Alpha'))
    if img is not None and not alpha and (ALPHA_HINT.search(mat.name) or ALPHA_HINT.search(img.name)):
        alpha = True
    return img, col, alpha


def img_key(img):
    base = os.path.basename(bpy.path.abspath(img.filepath_raw or img.filepath or '')).lower()
    return (base or re.sub(r'\.\d{3}$', '', img.name).lower(), tuple(img.size))


def pow2floor(x):
    return 1 << max(0, int(math.floor(math.log2(max(1, x)))))


def plan_cells(items, A):
    """items: [{'w':luas, 'flat':bool}] → ukuran sel pangkat dua lalu ditata buddy-quadtree. Mengisi it['cell']."""
    flat_s = 16 if A >= 256 else 8
    tex = [it for it in items if not it['flat']]
    for it in items:
        if it['flat']:
            it['s'] = flat_s
    free_area = A * A - flat_s * flat_s * (len(items) - len(tex))
    W = sum(it['w'] for it in tex) or 1.0
    for it in tex:
        it['s'] = max(32, min(A, pow2floor(math.sqrt(max(1.0, free_area * it['w'] / W)))))
    while sum(it['s'] ** 2 for it in items) > A * A:
        big = max(items, key=lambda it: (it['s'], -it['w']))
        if big['s'] <= 4:
            break
        big['s'] //= 2
    while True:
        tot = sum(it['s'] ** 2 for it in items)
        cand = [it for it in tex if it['s'] * 2 <= A and tot + 3 * it['s'] ** 2 <= A * A]
        if not cand:
            break
        best = max(cand, key=lambda it: it['w'] / it['s'] ** 2)
        best['s'] *= 2
    free = [(0, 0, A)]
    for it in sorted(items, key=lambda it: -it['s']):
        fits = [fr for fr in free if fr[2] >= it['s']]
        fr = min(fits, key=lambda fr: fr[2])
        free.remove(fr)
        x, y, s = fr
        while s > it['s']:
            s //= 2
            free += [(x + s, y, s), (x, y + s, s), (x + s, y + s, s)]
        it['cell'] = (x, y, s)


def lin2srgb(c):
    c = max(0.0, min(1.0, c))
    return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def uv_mask(tri_uv, res):
    """Texel (res×res, baris 0 = v 0) yang tersentuh segitiga UV. tri_uv: (T,3,2) dalam 0-1. Sampel barisentrik
    berjarak <= 0,5 texel sepanjang tiap sisi (dikelompokkan per kerapatan, diproses berpotongan): setiap texel
    yang seluruhnya di dalam segitiga pasti kena; texel tepi yang terlewat diisi dilate."""
    mask = np.zeros((res, res), bool)
    if len(tri_uv) == 0:
        return mask
    P = tri_uv * res
    ext = np.max(np.linalg.norm(P - np.roll(P, 1, axis=1), axis=2), axis=1)
    nlev = np.clip(np.ceil(2.0 * ext).astype(np.int64) + 1, 1, 2048)  # batas memori; celah langka diisi dilate
    for n in np.unique(nlev):
        T = P[nlev == n]
        i, j = np.mgrid[0:n + 1, 0:n + 1]
        keep = (i + j) <= n
        bu, bv = (i[keep] / n)[None, :, None], (j[keep] / n)[None, :, None]
        step = max(1, 4_000_000 // bu.shape[1])
        for c0 in range(0, len(T), step):
            t = T[c0:c0 + step]
            pts = t[:, None, 0] + bu * (t[:, None, 1] - t[:, None, 0]) + bv * (t[:, None, 2] - t[:, None, 0])
            # geser sedikit ke titik berat: sampel yang tepat di batas texel (mis. u=0,75 → x=1512,0) tidak
            # mengklaim texel di luar pulau (warna latar ikut dipakai lalu tidak di-dilate)
            pts += (t.mean(axis=1)[:, None] - pts) * 1e-5
            q = np.clip(np.floor(pts.reshape(-1, 2)).astype(np.int64), 0, res - 1)
            mask[q[:, 1], q[:, 0]] = True
    return mask


def dilate(px, mask, passes):
    """Isi texel di luar mask dengan rata-rata tetangga yang sudah terisi (8 arah), `passes` lintasan; sisanya
    rata-rata warna tercakup. Mencegah warna latar tekstur (hitam/alpha 0) bocor ke tepi pulau saat diperkecil."""
    m = mask.copy()
    if not m.any():
        return px
    px = px.copy()
    H, W = m.shape
    for _ in range(passes):
        if m.all():
            break
        mf = m.astype(np.float32)
        pm = px * mf[..., None]
        acc = np.zeros_like(px)
        cnt = np.zeros((H, W), np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if not (dy or dx):
                    continue
                ys, yd = slice(max(dy, 0), H + min(dy, 0)), slice(max(-dy, 0), H + min(-dy, 0))
                xs, xd = slice(max(dx, 0), W + min(dx, 0)), slice(max(-dx, 0), W + min(-dx, 0))
                acc[yd, xd] += pm[ys, xs]
                cnt[yd, xd] += mf[ys, xs]
        new = (~m) & (cnt > 0)
        px[new] = acc[new] / cnt[new][:, None]
        m |= new
    if not m.all():
        px[~m] = px[m].mean(axis=0)
    return px


def build_atlas(body, A, tmp, cid):
    """Semua material body → satu atlas A×A; UV tiap faset dipetakan ke selnya. Kembalikan (alpha?, jumlah sel).
    Alpha (MASK) hanya dari material/gambar bernama rambut/bulu mata/alis (ALPHA_HINT) dan hanya dihitung di texel
    yang tercakup UV; material lain dipaksa opak. Tepi pulau UV dilebarkan (dilate) sebelum diperkecil."""
    me = body.data
    npoly = len(me.polygons)
    mi = np.zeros(npoly, np.int64)
    me.polygons.foreach_get('material_index', mi)
    area = np.zeros(npoly)
    me.polygons.foreach_get('area', area)
    mats = list(me.materials) or [None]
    mi = np.clip(mi, 0, len(mats) - 1)
    items, slot2item = {}, {}
    for si in sorted(set(mi.tolist())):
        img, col, alpha = mat_info(mats[si])
        if img is not None and (img.size[0] == 0 or img.size[1] == 0):
            warn(f'{cid}: gambar {img.name} tidak terbaca → warna datar')
            img = None
        key = ('img',) + img_key(img) if img is not None else ('col',) + tuple(round(c, 3) for c in col)
        it = items.setdefault(key, {'img': img, 'col': col, 'alpha': False, 'hint': False, 'flat': img is None,
                                    'w': 0.0, 'slots': [], 'mats': []})
        it['alpha'] |= alpha
        mname = mats[si].name if mats[si] else ''
        it['hint'] |= bool(ALPHA_HINT.search(mname) or (img is not None and ALPHA_HINT.search(img.name)))
        it['w'] += float(area[mi == si].sum())
        it['slots'].append(si)
        it['mats'].append(mname)
        slot2item[si] = it
    items = list(items.values())
    plan_cells(items, A)
    # UV per loop (urutan faset), digeser ke tile 0-1
    nl = len(me.loops)
    uv = np.empty(nl * 2)
    me.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    ls = np.empty(npoly, np.int64)
    lt = np.empty(npoly, np.int64)
    me.polygons.foreach_get('loop_start', ls)
    me.polygons.foreach_get('loop_total', lt)
    order = np.repeat(ls, lt) + (np.arange(lt.sum()) - np.repeat(np.cumsum(lt) - lt, lt))
    lp = np.repeat(np.arange(npoly), lt)
    starts = np.cumsum(lt) - lt
    u_ord = uv[order]
    lo = np.floor(np.minimum.reduceat(u_ord, starts, axis=0) + 1e-3)  # toleransi presisi di tepi 0/1
    sh = u_ord - lo[lp]
    hi = np.maximum.reduceat(sh, starts, axis=0)
    n_out = int(np.any(lo != 0, axis=1).sum())
    n_span = int(np.any(hi > 1.0 + 1e-3, axis=1).sum())
    if n_out:
        warn(f'{cid}: {n_out} faset ber-UV di luar 0-1 digeser (fract)')
    if n_span:
        warn(f'{cid}: {n_span} faset melintasi batas tile UV dijepit ke 0-1')
    sh = np.clip(sh, 0.0, 1.0)
    # segitiga kipas per faset (indeks ke larik loop berurutan) untuk mask cakupan UV
    ntri = np.maximum(lt - 2, 0)
    tpoly = np.repeat(np.arange(npoly), ntri)
    tj = np.arange(ntri.sum()) - np.repeat(np.cumsum(ntri) - ntri, ntri)
    ta = starts[tpoly]
    tri_loops = np.stack([ta, ta + tj + 1, ta + tj + 2], axis=1)

    atlas = np.zeros((A, A, 4), np.float32)
    atlas[..., 3] = 1.0
    any_alpha = False
    for it in items:
        x, y, s = it['cell']
        if it['img'] is None:
            atlas[y:y + s, x:x + s, :3] = [lin2srgb(c) for c in it['col'][:3]]
            continue
        pad = int(min(2, s // 8))
        inner = s - 2 * pad
        # resolusi kerja R = inner·k (≈ ukuran asli, maks 2048): resampel Blender di sini hampir 1:1, lalu
        # diperkecil sendiri dengan rata-rata BERBOBOT mask cakupan UV (latar tekstur tidak ikut tercampur)
        k = int(max(1, min(max(1, 2048 // inner), round(max(it['img'].size) / inner))))
        R = inner * k
        cp = it['img'].copy()
        if tuple(cp.size) != (R, R):
            cp.scale(R, R)
        px = np.empty(R * R * 4, np.float32)
        cp.pixels.foreach_get(px)
        px = px.reshape(R, R, 4)
        bpy.data.images.remove(cp)
        sel = np.isin(mi[tpoly], it['slots'])
        mask = uv_mask(sh[tri_loops[sel]], R)
        a_src = px[..., 3]
        transp = float((a_src[mask] < 0.5).mean()) if mask.any() else 0.0
        keep_alpha = bool(it['alpha'] and it['hint'] and transp > 0)
        valid = mask
        if not keep_alpha:
            # material opak: texel transparan = latar tekstur (juga yang terjangkau segitiga hasil decimate yang
            # melintasi sambungan UV) → tidak dipakai, diisi warna tetangga oleh dilate
            valid = mask & (a_src >= 0.95)  # 0,95: texel tepi yang tercampur latar saat resampel ikut dibuang
            if not valid.any():
                valid = mask
        if k > 1:
            wm = valid.reshape(inner, k, inner, k).astype(np.float32)
            num = (px.reshape(inner, k, inner, k, 4) * wm[..., None]).sum(axis=(1, 3))
            den = wm.sum(axis=(1, 3))
            valid = den > 0
            px = np.where(valid[..., None], num / np.maximum(den, 1e-9)[..., None],
                          px.reshape(inner, k, inner, k, 4).mean(axis=(1, 3)))
        px = dilate(px.astype(np.float32), valid, 8)
        if keep_alpha:
            any_alpha = True
        else:
            if it['alpha'] and float(a_src.min()) < 0.5:
                warn(f'{cid}: alpha material {"/".join(it["mats"])} dipaksa 1 (bukan rambut/bulu mata/alis; '
                     f'{transp:.1%} texel tercakup UV transparan, diisi warna tetangga)')
            px[..., 3] = 1.0
        if pad:
            px = np.pad(px, ((pad, pad), (pad, pad), (0, 0)), mode='edge')
        atlas[y:y + s, x:x + s] = px
    # UV ke sel atlas (gambar sudah ditaruh di dalam bingkai pad yang sama)
    cell = np.array([slot2item[int(m)]['cell'] for m in mi], np.float64)[lp]
    pad = np.minimum(2.0, np.floor(cell[:, 2] / 8.0))
    new = np.empty_like(sh)
    new[:, 0] = (cell[:, 0] + pad + sh[:, 0] * (cell[:, 2] - 2 * pad)) / A
    new[:, 1] = (cell[:, 1] + pad + sh[:, 1] * (cell[:, 2] - 2 * pad)) / A
    out = np.empty_like(uv)
    out[order] = new
    me.uv_layers[0].data.foreach_set('uv', out.ravel())
    # gambar + material
    img = bpy.data.images.new(f'{cid}_atlas', A, A, alpha=True)
    img.pixels.foreach_set(atlas.ravel())
    ext, fmt = ('png', 'PNG') if any_alpha else ('jpg', 'JPEG')
    path = os.path.join(tmp, f'{cid}_atlas.{ext}')
    img.filepath_raw = path
    img.file_format = fmt
    img.save()
    bpy.data.images.remove(img)
    img = bpy.data.images.load(path)
    img.name = 'body'
    mat = bpy.data.materials.new('body')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    tx = nt.nodes.new('ShaderNodeTexImage')
    tx.image = img
    nt.links.new(tx.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Roughness'].default_value = 1.0
    if any_alpha:
        rnd = nt.nodes.new('ShaderNodeMath')
        rnd.operation = 'ROUND'
        nt.links.new(tx.outputs['Alpha'], rnd.inputs[0])
        nt.links.new(rnd.outputs[0], bsdf.inputs['Alpha'])
    me.materials.clear()
    me.materials.append(mat)
    me.polygons.foreach_set('material_index', np.zeros(npoly, np.int64))
    return any_alpha, len(items)


# ---------------------------------------------------------------- GLB baca/tulis/cek

def read_glb(path):
    data = open(path, 'rb').read()
    off, js, binc = 12, None, b''
    while off < len(data):
        clen, ctype = struct.unpack_from('<II', data, off)
        chunk = data[off + 8:off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(chunk)
        elif ctype == 0x004E4942:
            binc = bytes(chunk)
        off += 8 + clen
    return js, binc


def write_glb(path, js, binc):
    if js.get('buffers'):
        js['buffers'][0]['byteLength'] = len(binc)
    jb = json.dumps(js, separators=(',', ':')).encode()
    jb += b' ' * (-len(jb) % 4)
    bb = binc + b'\0' * (-len(binc) % 4)
    total = 12 + 8 + len(jb) + (8 + len(bb) if bb else 0)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(jb), 0x4E4F534A) + jb)
        if bb:
            f.write(struct.pack('<II', len(bb), 0x004E4942) + bb)


def strip_extras(o):
    if isinstance(o, dict):
        o.pop('extras', None)
        for v in o.values():
            strip_extras(v)
    elif isinstance(o, list):
        for v in o:
            strip_extras(v)


COMP = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def compact(js, binc):
    """Bangun ulang buffer hanya dengan accessor/gambar yang masih dirujuk."""
    used = []

    def use(i):
        if i is not None and i not in used:
            used.append(i)
    for m in js.get('meshes', []):
        for pr in m['primitives']:
            for v in pr['attributes'].values():
                use(v)
            use(pr.get('indices'))
    for s in js.get('skins', []):
        use(s.get('inverseBindMatrices'))
    for a in js.get('animations', []):
        for sm in a['samplers']:
            use(sm['input'])
            use(sm['output'])
    out, views, amap = bytearray(), [], {}
    for old in used:
        acc = js['accessors'][old]
        bv = js['bufferViews'][acc['bufferView']]
        size = COMP[acc['componentType']] * NCOMP[acc['type']]
        stride = bv.get('byteStride', size)
        start = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
        raw = b''.join(binc[start + i * stride:start + i * stride + size] for i in range(acc['count'])) \
            if stride != size else binc[start:start + size * acc['count']]
        out += b'\0' * (-len(out) % 4)
        nv = {'buffer': 0, 'byteOffset': len(out), 'byteLength': len(raw)}
        if 'target' in bv:
            nv['target'] = bv['target']
        views.append(nv)
        out += raw
        acc = dict(acc, bufferView=len(views) - 1)
        acc.pop('byteOffset', None)
        amap[old] = acc
    for im in js.get('images', []):
        if 'bufferView' in im:
            bv = js['bufferViews'][im['bufferView']]
            raw = binc[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
            out += b'\0' * (-len(out) % 4)
            views.append({'buffer': 0, 'byteOffset': len(out), 'byteLength': len(raw)})
            out += raw
            im['bufferView'] = len(views) - 1
    idx = {old: i for i, old in enumerate(used)}
    js['accessors'] = [amap[o] for o in used]
    js['bufferViews'] = views
    for m in js.get('meshes', []):
        for pr in m['primitives']:
            pr['attributes'] = {k: idx[v] for k, v in pr['attributes'].items()}
            if 'indices' in pr:
                pr['indices'] = idx[pr['indices']]
    for s in js.get('skins', []):
        if 'inverseBindMatrices' in s:
            s['inverseBindMatrices'] = idx[s['inverseBindMatrices']]
    for a in js.get('animations', []):
        for sm in a['samplers']:
            sm['input'], sm['output'] = idx[sm['input']], idx[sm['output']]
    return bytes(out)


def img_dims(js, binc, i):
    im = js['images'][i]
    bv = js['bufferViews'][im['bufferView']]
    raw = binc[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
    if raw[:8] == b'\x89PNG\r\n\x1a\n':
        return struct.unpack('>II', raw[16:24])
    j = 2
    while j < len(raw) - 9:
        if raw[j] != 0xFF:
            j += 1
            continue
        mk = raw[j + 1]
        if mk in (0xC0, 0xC1, 0xC2):
            h, w = struct.unpack('>HH', raw[j + 5:j + 9])
            return w, h
        j += 2 + struct.unpack('>H', raw[j + 2:j + 4])[0]
    return 0, 0


def fix_char_glb(path, alpha):
    """Rapikan JSON: material sesuai kontrak (hanya baseColor), tanpa extras/ekstensi material."""
    js, binc = read_glb(path)
    strip_extras(js)
    for m in js.get('materials', []):
        pbr = m.get('pbrMetallicRoughness', {})
        nm = {'name': m.get('name', ''), 'pbrMetallicRoughness': {'metallicFactor': 0.0, 'roughnessFactor': 1.0}}
        if m.get('name') == 'body' and 'baseColorTexture' in pbr:
            nm['pbrMetallicRoughness']['baseColorTexture'] = {'index': pbr['baseColorTexture']['index']}
            nm['alphaMode'] = 'MASK' if alpha else 'OPAQUE'
            if alpha:
                nm['alphaCutoff'] = 0.5
                nm['doubleSided'] = True  # kartu rambut/bulu mata terlihat dari dua sisi
        else:
            nm['pbrMetallicRoughness']['baseColorFactor'] = [1.0, 1.0, 1.0, 1.0]
            if m.get('doubleSided'):
                nm['doubleSided'] = True
        js['materials'][js['materials'].index(m)] = nm
    for k in ('extensionsUsed', 'extensionsRequired'):
        if k in js:
            js[k] = [e for e in js[k] if not e.startswith('KHR_materials')]
            if not js[k]:
                del js[k]
    js.pop('animations', None)
    for me in js.get('meshes', []):  # jaring pengaman: tanpa morph target
        me.pop('weights', None)
        for pr in me['primitives']:
            pr.pop('targets', None)
    write_glb(path, js, compact(js, binc))


def check_char_glb(path, bones, budget, A, cid):
    js, binc = read_glb(path)
    nodes = js['nodes']
    arm = [n for n in nodes if n.get('name') == 'Armature']
    ident = all(not any(k in n for k in ('rotation', 'scale', 'translation', 'matrix')) or
                (n.get('translation', [0, 0, 0]) == [0, 0, 0] and n.get('scale', [1, 1, 1]) == [1, 1, 1] and
                 n.get('rotation', [0, 0, 0, 1]) == [0, 0, 0, 1]) for n in arm)
    if len(arm) != 1 or not ident:
        warn(f'{cid}: simpul Armature tidak tunggal/identitas')
    skins = js.get('skins', [])
    jn = sorted(nodes[j]['name'] for j in skins[0]['joints']) if skins else []
    if jn != sorted(bones):
        warn(f'{cid}: tulang skin {len(jn)} ≠ {len(bones)} atau nama berubah')
    tris, names = {}, []
    for ni, n in enumerate(nodes):
        if 'mesh' not in n:
            continue
        names.append(n.get('name'))
        if any(k in n for k in ('rotation', 'scale', 'translation', 'matrix')):
            warn(f'{cid}: simpul mesh {n.get("name")} tidak identitas')
        t = 0
        for pr in js['meshes'][n['mesh']]['primitives']:
            if 'JOINTS_1' in pr['attributes'] or 'JOINTS_0' not in pr['attributes']:
                warn(f'{cid}: {n.get("name")} pengaruh tulang tidak 1-4')
            if pr.get('targets'):
                warn(f'{cid}: {n.get("name")} berisi morph target')
            t += js['accessors'][pr['indices']]['count'] // 3
        tris[n.get('name')] = t
    if tris.get('body', 0) > budget:
        warn(f'{cid}: body {tris.get("body")} segitiga > {budget}')
    if tris.get('hijab', 0) > 1500:
        warn(f'{cid}: hijab {tris["hijab"]} segitiga > 1500')
    for i in range(len(js.get('images', []))):
        w, h = img_dims(js, binc, i)
        if w > A or h > A:
            warn(f'{cid}: tekstur {w}x{h} > {A}')
    if js.get('animations'):
        warn(f'{cid}: GLB berisi animasi')
    return tris, names


# ---------------------------------------------------------------- ekspor

def export_glb(path, objs, anim=False, jpeg=False):
    select_only(objs)
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
              export_animations=anim, export_skins=True, export_influence_nb=4, export_all_influences=False,
              export_def_bones=False, export_leaf_bone=False, export_rest_position_armature=True,
              export_extras=False, export_materials='EXPORT', export_image_format='JPEG' if jpeg else 'AUTO',
              export_jpeg_quality=90, export_image_quality=90, export_morph=False, export_cameras=False,
              export_lights=False, export_tangents=False, export_normals=True, export_texcoords=True,
              export_vertex_color='NONE', export_colors=False, export_attributes=False,
              export_armature_object_remove=False, export_hierarchy_flatten_bones=False)
    if anim:
        kw.update(export_animation_mode='ACTIONS', export_force_sampling=True, export_frame_step=1,
                  export_optimize_animation_size=False, export_anim_slide_to_zero=True,
                  export_bake_animation=False, export_reset_pose_bones=True, export_anim_single_armature=True,
                  export_merge_animation='ACTION', export_frame_range=False, export_nla_strips=True)
    call_op(bpy.ops.export_scene.gltf, **kw)


# ---------------------------------------------------------------- karakter: satu varian

def convert_char(path, out, args, hijab_mod, hijab):
    cid = char_id(path)
    arm, meshes, info = load_char(path)
    hij = None
    if hijab:
        try:
            hij = hijab_mod.add_hijab(arm, meshes, color=(1, 1, 1), hair_materials=('hair',))
        finally:
            for w in getattr(hijab_mod, 'WARNINGS', []):
                warn(f'{cid}-hijab: {w}')
        alive = []
        for m in meshes:
            try:
                if m.name in bpy.data.objects and len(m.data.polygons) > 0:
                    alive.append(m)
                elif m.name in bpy.data.objects:
                    bpy.data.objects.remove(m, do_unlink=True)
            except ReferenceError:
                pass
        meshes = alive
        hij.name = hij.data.name = 'hijab'
    for m in meshes:
        prep_mesh(m)
    src_tris = sum(tri_count(m) for m in meshes)
    decimate(meshes, args.tris)
    body = join(meshes, 'body')
    bones = [b for b in BONES if not (args.drop_fingers and FINGER_RE.match(b))]
    missing = [b for b in bones if b not in arm.data.bones]
    if missing:
        warn(f'{cid}: {len(missing)} tulang Mixamo tidak ada (mis. {missing[0]})')
    extra = [b.name for b in arm.data.bones if b.name not in BONES]
    if extra:
        warn(f'{cid}: {len(extra)} tulang tambahan non-Mixamo ikut diekspor (mis. {extra[0]})')
    valid = [b.name for b in arm.data.bones if not (args.drop_fingers and FINGER_RE.match(b.name))]
    fix_weights(body, valid, args.drop_fingers)
    if hij is not None:
        fix_weights(hij, valid, args.drop_fingers)
    if args.drop_fingers:
        drop_finger_bones(arm)
    alpha, ncell = build_atlas(body, args.atlas, args.tmp, cid + ('-hijab' if hijab else ''))
    objs = [arm, body] + ([hij] if hij is not None else [])
    for o in objs[1:]:
        o.parent = arm
        o.matrix_parent_inverse = Matrix.Identity(4)
        o.matrix_basis = Matrix.Identity(4)
    fn = f'{cid}-hijab.glb' if hijab else f'{cid}.glb'
    dst = os.path.join(out, fn)
    export_glb(dst, objs, jpeg=not alpha)
    fix_char_glb(dst, alpha)
    tris, names = check_char_glb(dst, [b.name for b in arm.data.bones], args.tris, args.atlas, cid)
    if sorted(names) != sorted(['body'] + (['hijab'] if hij is not None else [])):
        warn(f'{cid}: mesh di GLB = {names}')
    if not 0.8 <= info['pinggul'] <= 1.2:
        warn(f'{cid}: pinggul {info["pinggul"]:.3f} m di luar 0,8-1,2')
    return {'id': cid, 'file': fn, 'tris': tris.get('body', 0), 'hijab_tris': tris.get('hijab', 0),
            'src_tris': src_tris, 'tinggi': info['tinggi'], 'pinggul': info['pinggul'], 'alpha': alpha,
            'cells': ncell, 'kb': os.path.getsize(dst) / 1024, 'info': info}


# ---------------------------------------------------------------- animasi

def source_action(src):
    ad = src.animation_data
    if ad is None:
        return None
    if ad.action is None:
        for tr in ad.nla_tracks:
            for st in tr.strips:
                if st.action:
                    ad.action = st.action
                    try:
                        if not ad.action_slot and st.action.slots:
                            ad.action_slot = st.action.slots[0]
                    except AttributeError:
                        pass
                    return st.action
    return ad.action


def ensure_fc(act, obj, path, i, group):
    try:
        return act.fcurve_ensure_for_datablock(obj, path, index=i, group_name=group)
    except (AttributeError, TypeError):
        return act.fcurves.new(path, index=i, action_group=group)


def put_keys(fc, vals):
    n = len(vals)
    fc.keyframe_points.add(n)
    co = np.empty(2 * n, np.float32)
    co[0::2] = np.arange(n)
    co[1::2] = vals
    fc.keyframe_points.foreach_set('co', co)
    try:
        fc.keyframe_points.foreach_set('interpolation', np.full(n, 1, np.int32))  # LINEAR
    except Exception:
        pass
    fc.update()


def build_anim_rig(ref, base_src, bones, f_anim):
    """Armature target: rotasi lokal rest dari karakter rujukan (T-pose), panjang/offset dari kerangka anim."""
    s_obj = base_src.matrix_world.to_scale()[0] * f_anim
    srcb = base_src.data.bones
    if ref is None:
        warn('tak ada FBX karakter untuk T-pose: rest anim.glb = frame 0 berkas animasi (BUKAN T-pose)')
        R = rot3(Matrix.Identity(4))
        rest = {b: Matrix.Translation(srcb[b].matrix_local.translation * s_obj) @ rot3(srcb[b].matrix_local).to_4x4()
                for b in bones}
        lens = {b: srcb[b].length * s_obj for b in bones}
        par = {b: (srcb[b].parent.name if srcb[b].parent else None) for b in bones}
        return rest, lens, par
    Rc, par = ref['rest'], ref['parent']
    rest = {}
    for b in bones:  # BONES berurutan induk dulu
        p = par.get(b)
        if p is None:
            rest[b] = rot3(Rc[b]).to_4x4()
            continue
        lrot = rot3(Rc[p]).transposed() @ rot3(Rc[b])
        sb, sp = srcb.get(b), srcb.get(p)
        if sb is not None and sp is not None:
            off = (sp.matrix_local.inverted() @ sb.matrix_local).translation * s_obj
        else:
            off = (Rc[p].inverted() @ Rc[b]).translation
        rest[b] = rest[p] @ Matrix.Translation(off) @ lrot.to_4x4()
    foot = PREFIX + 'LeftFoot'
    zc = Rc[foot].translation.z - Rc[HIPS].translation.z
    za = rest[foot].translation.z - rest[HIPS].translation.z
    hz = ref['pinggul'] * (za / zc) if abs(zc) > 1e-6 else ref['pinggul']
    for b in rest:
        rest[b] = Matrix.Translation((0, 0, hz)) @ rest[b]
    lens = {b: (srcb[b].length * s_obj if b in srcb else ref['len'][b]) for b in bones}
    return rest, lens, {b: par.get(b) for b in bones}


def make_armature(rest, lens, par, bones):
    ad = bpy.data.armatures.new('AnimRig')
    arm = bpy.data.objects.new('AnimRig', ad)
    bpy.context.scene.collection.objects.link(arm)
    select_only([arm])
    bpy.ops.object.mode_set(mode='EDIT')
    for b in bones:
        eb = ad.edit_bones.new(b)
        eb.head = (0, 0, 0)
        eb.tail = (0, max(lens[b], 0.01), 0)
        eb.matrix = rest[b]
        if par[b]:
            eb.parent = ad.edit_bones[par[b]]
        eb.use_connect = False
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    return arm


def anim_scale(src):
    """Faktor 10^k agar paha+betis kerangka anim 0,5-1,3 m (dunia)."""
    mw = src.matrix_world
    b = src.data.bones
    try:
        leg = sum(((mw @ b[PREFIX + 'Left' + c].head_local) - (mw @ b[PREFIX + 'Left' + p].head_local)).length
                  for p, c in (('UpLeg', 'Leg'), ('Leg', 'Foot')))
    except KeyError:
        return 1.0
    k = round(math.log10(0.85 / leg)) if leg > 0 else 0
    return 10.0 ** k


def convert_anims(files, ref, out, drop_fingers):
    wipe()
    sc = bpy.context.scene
    bones = [b for b in BONES if not (drop_fingers and FINGER_RE.match(b))]
    R_fix = ref['R_fix'].to_3x3() if ref else Matrix.Identity(3)
    chosen = {}
    for p in sorted(files, key=name_order):
        r = role_of(p)
        if r in chosen:
            warn(f'peran {r}: {os.path.basename(p)} diabaikan (sudah {os.path.basename(chosen[r])})')
            continue
        chosen[r] = p
    arm, rest3, klip = None, None, {}
    for role, p in chosen.items():
        before_act = set(bpy.data.actions)
        before_obj = set(bpy.data.objects)
        try:
            objs = import_fbx(p)
        except Exception as e:  # FBX rusak/terpotong: lewati berkas ini saja
            warn(f'{os.path.basename(p)}: impor gagal ({type(e).__name__}: {str(e).strip()[:120]}) → dilewati')
            for o in set(bpy.data.objects) - before_obj:
                bpy.data.objects.remove(o, do_unlink=True)
            continue
        src = pick_armature(objs)
        act = source_action(src) if src else None
        if src is None or act is None:
            warn(f'{os.path.basename(p)}: tanpa armature/action, dilewati')
            for o in objs:
                bpy.data.objects.remove(o, do_unlink=True)
            continue
        fix_prefix(src)
        f_anim = anim_scale(src)
        if arm is None:
            cand = [b for b in bones if (b in ref['rest'] if ref else b in src.data.bones)]
            rest, lens, par = build_anim_rig(ref, src, cand, f_anim)
            have = [b for b in bones if b in rest]
            arm = make_armature(rest, lens, par, have)
            bones = have
            R = {b: arm.data.bones[b].matrix_local.copy() for b in bones}
            rest3 = {b: rot3(R[b]) for b in bones}
            par = {b: (arm.data.bones[b].parent.name if arm.data.bones[b].parent else None) for b in bones}
        miss = [b for b in bones if b not in src.pose.bones]
        if miss:
            warn(f'{os.path.basename(p)}: {len(miss)} tulang tidak ada di animasi (diam di rest)')
        src_fps = sc.render.fps / (sc.render.fps_base or 1.0)
        fr = act.frame_range
        start, end = float(fr[0]), float(fr[1])
        n = int(round((end - start) / src_fps * FPS)) + 1
        mw = src.matrix_world
        S3 = f_anim * R_fix
        rot = {b: np.empty((n, 4)) for b in bones}
        dw = np.empty((n, 3))  # pergeseran Hips dari rest, ruang dunia Blender (Z-atas)
        for i in range(n):
            t = start + i * src_fps / FPS
            sc.frame_set(int(math.floor(t)), subframe=t - math.floor(t))
            Q = {}
            for b in bones:
                pb = src.pose.bones.get(b)
                if pb is None:
                    Q[b] = None
                    continue
                Q[b] = (R_fix @ (mw @ pb.matrix).to_3x3()).normalized()
            for b in bones:
                pr = par[b]
                if Q[b] is None:
                    q = (1.0, 0.0, 0.0, 0.0)
                    rot[b][i] = q
                    continue
                if pr is None:
                    L = rest3[b].transposed() @ Q[b]
                else:
                    Qp = Q[pr] if Q[pr] is not None else rest3[pr]
                    L = rest3[b].transposed() @ rest3[pr] @ Qp.transposed() @ Q[b]
                q = L.to_quaternion()
                if i and np.dot(rot[b][i - 1], q) < 0:
                    q.negate()
                rot[b][i] = q
            ph = S3 @ (mw @ src.pose.bones[HIPS].matrix).translation
            dw[i] = ph - R[HIPS].translation
        if role in IN_PLACE and n > 1:
            drift = dw[-1, :2] - dw[0, :2]  # horizontal = X/Y Blender (= X/Z glTF)
            dlen = float(np.hypot(*drift))
            if dlen > DRIFT_MAX:
                dw[:, :2] -= np.linspace(0.0, 1.0, n)[:, None] * drift[None, :]
                warn(f'{role} ({os.path.basename(p)}): root motion {dlen:.2f} m dibuang (rampa linier; klip in place)')
        M3 = np.array(rest3[HIPS].transposed())
        loc = dw @ M3.T
        for o in objs:
            data = o.data
            bpy.data.objects.remove(o, do_unlink=True)
            if isinstance(data, bpy.types.Armature) and data.users == 0:
                bpy.data.armatures.remove(data)
            elif isinstance(data, bpy.types.Mesh) and data.users == 0:
                bpy.data.meshes.remove(data)
        for a in set(bpy.data.actions) - before_act:
            bpy.data.actions.remove(a)
        act2 = bpy.data.actions.new(role)
        act2.use_fake_user = True
        ad = arm.animation_data or arm.animation_data_create()
        ad.action = act2
        for b in bones:
            dp = f'pose.bones["{b}"].rotation_quaternion'
            for j in range(4):
                put_keys(ensure_fc(act2, arm, dp, j, b), rot[b][:, j])
        for j in range(3):
            put_keys(ensure_fc(act2, arm, f'pose.bones["{HIPS}"].location', j, HIPS), loc[:, j])
        tr = ad.nla_tracks.new()
        tr.name = role
        tr.strips.new(role, 0, act2)
        ad.action = None
        klip[role] = {'durasi': round((n - 1) / FPS, 4), 'sumber': os.path.basename(p)}
    if arm is None:
        return None, {}
    arm.name = arm.data.name = 'Armature'
    sc.render.fps, sc.render.fps_base = FPS, 1.0
    dst = os.path.join(out, 'anim.glb')
    export_glb(dst, [arm], anim=True)
    fix_anim_glb(dst, list(klip), bones)
    return dst, klip


def fix_anim_glb(path, roles, bones):
    js, binc = read_glb(path)
    strip_extras(js)
    nodes = js['nodes']
    hips = next(i for i, n in enumerate(nodes) if n.get('name') == HIPS)
    for a in js.get('animations', []):
        nm = a.get('name', '')
        if nm not in roles:  # mis. "idle|Slot" / "Armature|idle"
            cand = [r for r in roles if r in re.split(r'[|]', nm)] or [r for r in roles if nm.startswith(r)]
            if cand:
                a['name'] = max(cand, key=len)
        ch, sm = [], []
        for c in a['channels']:
            pth, node = c['target']['path'], c['target'].get('node')
            if pth == 'rotation' or (pth == 'translation' and node == hips):
                sm.append(a['samplers'][c['sampler']])
                ch.append(dict(c, sampler=len(sm) - 1))
        a['channels'], a['samplers'] = ch, sm
    js.pop('skins', None)  # pengekspor membuat skin kosong untuk armature tanpa mesh
    for n in nodes:
        n.pop('skin', None)
    for m in ('meshes', 'materials', 'images', 'textures', 'samplers'):
        if js.get(m):
            warn(f'anim.glb berisi {m}')
    write_glb(path, js, compact(js, binc))
    got = sorted(a['name'] for a in js.get('animations', []))
    if got != sorted(roles):
        warn(f'anim.glb: animasi {got} ≠ peran {sorted(roles)}')
    for a in js.get('animations', []):
        rotn = {c['target']['node'] for c in a['channels'] if c['target']['path'] == 'rotation'}
        if len(rotn) != len(bones):
            warn(f'anim.glb {a["name"]}: rotasi {len(rotn)} tulang ≠ {len(bones)}')
    names = sorted(n.get('name') for n in nodes if n.get('name', '').startswith(PREFIX))
    if names != sorted(bones):
        warn(f'anim.glb: tulang {len(names)} ≠ {len(bones)}')


# ---------------------------------------------------------------- utama

def parse(argv):
    if argv is None:
        argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser(prog='mixamo_convert')
    ap.add_argument('--src', default=os.path.join('assets-src', 'vendor', 'mixamo'))
    ap.add_argument('--out', default=os.path.join('public', 'models', 'mixamo'))
    ap.add_argument('--atlas', type=int, default=512)
    ap.add_argument('--tris', type=int, default=5000)
    ap.add_argument('--only', choices=('semua', 'karakter', 'anim'), default='semua')
    ap.add_argument('--hijab', choices=('auto', 'off'), default='auto')
    ap.add_argument('--drop-fingers', action='store_true')
    ap.add_argument('--tmp', default=None)
    a = ap.parse_args(argv)
    a.src = a.src if os.path.isabs(a.src) else os.path.join(ROOT, a.src)
    a.out = a.out if os.path.isabs(a.out) else os.path.join(ROOT, a.out)
    if a.atlas & (a.atlas - 1):
        warn(f'--atlas {a.atlas} bukan pangkat dua → {pow2floor(a.atlas)}')
        a.atlas = pow2floor(a.atlas)
    return a


def load_hijab_mod():
    p = os.path.join(HERE, 'mixamo_hijab.py')
    if not os.path.exists(p):
        return None
    spec = importlib.util.spec_from_file_location('mixamo_hijab', p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod if hasattr(mod, 'add_hijab') else None


def build(argv=None):
    WARN.clear()
    args = parse(argv)
    if args.tmp:
        os.makedirs(args.tmp, exist_ok=True)
    args.tmp = tempfile.mkdtemp(prefix='mixamo_', dir=args.tmp)
    os.makedirs(args.out, exist_ok=True)
    lines = []
    try:
        chars, anims = collect(args.src, args.tmp)
        man_p = os.path.join(args.out, 'manifest.json')
        man = {'version': 1, 'anim': 'anim.glb', 'karakter': {}, 'klip': {}}
        if os.path.exists(man_p):
            try:
                old = json.load(open(man_p, encoding='utf-8'))
                man['karakter'], man['klip'] = old.get('karakter', {}), old.get('klip', {})
            except Exception:
                warn('manifest.json lama tak terbaca, ditulis ulang')
        hmod = load_hijab_mod() if args.hijab == 'auto' else None
        ref, seen = None, set()
        if args.only in ('semua', 'karakter'):
            for p in chars:
                cid = char_id(p)
                if cid in seen:
                    warn(f'id {cid} ganda: {os.path.basename(p)} diabaikan')
                    continue
                seen.add(cid)
                g = GENDER.get(cid)
                if g is None:
                    warn(f'id "{cid}" tidak ada di tabel GENDER → dianggap pria (p)')
                    g = 'p'
                try:
                    r = convert_char(p, args.out, args, hmod, False)
                except Exception as e:  # satu karakter rusak tidak menggagalkan yang lain; entri lama dipertahankan
                    warn(f'{cid}: konversi GAGAL ({type(e).__name__}: {str(e).strip()[:120]}) → dilewati')
                    continue
                ref = ref or r['info']
                entry = {'g': g, 'glb': r['file'], 'hijab': None, 'tris': r['tris'],
                         'tinggi': round(r['tinggi'], 3), 'pinggul': round(r['pinggul'], 3)}
                line = (f"{cid}: g={g} tris {r['src_tris']}→{r['tris']} tinggi={r['tinggi']:.3f} "
                        f"pinggul={r['pinggul']:.3f} sel={r['cells']} alpha={'MASK' if r['alpha'] else 'OPAQUE'} "
                        f"{r['kb']:.0f} KB")
                if g == 'w' and args.hijab == 'auto':
                    if hmod is None:
                        warn(f'{cid}: mixamo_hijab.py belum ada / tanpa add_hijab → varian hijab dilewati')
                    else:
                        try:
                            h = convert_char(p, args.out, args, hmod, True)
                            entry['hijab'] = h['file']
                            line += f" | hijab tris={h['tris']}+{h['hijab_tris']} {h['kb']:.0f} KB"
                        except Exception as e:
                            warn(f'{cid}: varian hijab gagal: {type(e).__name__}: {e}')
                man['karakter'][cid] = entry
                lines.append(line)
        if args.only in ('semua', 'anim') and anims:
            for p in chars if ref is None else []:
                try:
                    ref = load_char(p)[2]
                    break
                except Exception as e:
                    warn(f'{os.path.basename(p)}: tak bisa dipakai sebagai rujukan T-pose ({e})')
            dst, klip = convert_anims(anims, ref, args.out, args.drop_fingers)
            if dst:
                man['klip'] = klip
                durs = ', '.join('%s %.2fs' % (k, v['durasi']) for k, v in klip.items())
                lines.append(f'anim.glb: {len(klip)} klip ({durs}) {os.path.getsize(dst) / 1024:.0f} KB')
        elif args.only in ('semua', 'anim'):
            warn('tidak ada FBX animasi')
        with open(man_p, 'w', encoding='utf-8') as f:
            json.dump(man, f, indent=1, ensure_ascii=False)
            f.write('\n')
        lines.insert(0, f'mixamo_convert: {len(chars)} FBX karakter, {len(anims)} FBX animasi → '
                        f'{os.path.relpath(args.out, ROOT)}')
        lines.append(f'peringatan: {len(WARN)}' + ''.join(f'\n  - {w}' for w in WARN))
        return '\n'.join(lines)
    finally:
        shutil.rmtree(args.tmp, ignore_errors=True)
