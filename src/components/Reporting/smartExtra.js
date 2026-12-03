/**
 * More built-in scans, written from shared parts.
 *
 * A scan is { id, title, group, services, sex?, normalImpression, lines }.
 * A line is [part name, normal sentence, [[name on the button, impression line], ...]].
 * Boxes: [mm] a size, [R/L] and [Right/Left] a side, [a/b] a choice, [ ] to type.
 */
const scan = (id, group, title, services, normalImpression, lines, sex) => ({
  id, group, title, services, normalImpression, ...(sex ? { sex } : {}),
  lines: lines.map(([name, normal, findings]) => ({ name, normal, findings: (findings || []).map(([label, imp]) => ({ label, imp: imp || '' })) })),
});

// ── Shared parts ─────────────────────────────────────────────────────────────
const BONES = (region) => ['Bones', `Visualised bones of the ${region} are normal in density and contour. No fracture or dislocation.`, [
  ['Fracture', 'Fracture of the [ ].'],
  ['Healing fracture', 'Healing fracture of the [ ] with callus.'],
  ['Dislocation', '[ ] dislocation — reduction and repeat radiograph.'],
  ['Osteopenia', 'Osteopenia.'],
  ['Lytic / sclerotic lesion', 'Bone lesion — MRI / orthopaedic opinion.'],
  ['Implant in situ', 'Orthopaedic implant in situ; no loosening.'],
]];
const JOINT = (region) => ['Joint space', 'Joint spaces are preserved. Articular margins are smooth.', [
  ['Osteoarthritis', `Osteoarthritis of the ${region}.`],
  ['Erosions', 'Erosive arthropathy — inflammatory arthritis to be considered.'],
  ['Effusion', `${region[0].toUpperCase()}${region.slice(1)} effusion.`],
]];
const NEAR_JOINTS = ['Adjacent joints', 'Visualised joints above and below are normal.', [
  ['Dislocation', '[ ] dislocation — reduction and repeat radiograph.'],
  ['Degenerative changes', 'Degenerative changes in the adjacent joint.'],
]];
const SOFT = ['Soft tissue', 'Soft tissues are normal. No calcification or foreign body.', [
  ['Swelling', 'Soft tissue swelling.'],
  ['Calcification', 'Soft tissue calcification.'],
  ['Foreign body', 'Radio-opaque foreign body.'],
]];
const jointXray = (id, title, services, region) => scan(id, 'XRAY', title, services, `Normal radiograph of the ${region}.`, [BONES(region), JOINT(region), SOFT]);
const longBoneXray = (id, title, services, region) => scan(id, 'XRAY', title, services, `Normal radiograph of the ${region}.`, [BONES(region), NEAR_JOINTS, SOFT]);

const ctSpine = (id, title, services, region, curve) => scan(id, 'CT', title, services, `No significant abnormality in the ${region} spine.`, [
  ['Alignment', `Normal ${region} ${curve} and alignment are maintained. No listhesis.`, [[`Loss of ${curve}`, `Loss of ${region} ${curve} — muscle spasm.`], ['Listhesis', '[ ] over [ ] grade [ ] listhesis.'], ['Scoliosis', 'Scoliosis.']]],
  ['Vertebral bodies', 'Vertebral body heights and bone density are normal. No fracture or destructive lesion.', [['Fracture', 'Fracture of [ ] — [stable/unstable]; spine surgery opinion.'], ['Compression fracture', '[ ] compression fracture.'], ['Lytic / sclerotic lesion', 'Vertebral lesion — MRI suggested.']]],
  ['Disc spaces', 'Intervertebral disc spaces are preserved.', [['Disc space narrowing', 'Degenerative disc disease at [ ].'], ['Multilevel', 'Multilevel degenerative changes (spondylosis).'], ['Disc herniation', 'Disc herniation at [ ] — MRI for neural assessment.']]],
  ['Posterior elements / joints', 'Facet joints and posterior elements are normal.', [['Facet arthropathy', 'Facet arthropathy at [ ].'], ['Posterior element fracture', 'Posterior element fracture at [ ].']]],
  ['Spinal canal', 'Bony spinal canal is normal in calibre.', [['Canal stenosis', 'Bony canal stenosis at [ ].']]],
  ['Soft tissue', 'Paraspinal soft tissues are normal.', [['Collection', 'Paraspinal collection — infective; MRI suggested.']]],
]);

const tube = (side) => [`${side} tube`, `${side} fallopian tube is normal in calibre with free peritoneal spill.`, [
  ['Cornual block', `${side} cornual block (spasm to be excluded).`],
  ['Distal block / hydrosalpinx', `${side} distal tubal block with hydrosalpinx.`],
  ['No free spill', `No free peritoneal spill on the ${side.toLowerCase()}.`],
]];
const follicleOvary = (side) => [`${side} ovary`, `${side} ovary is normal with small antral follicles; no dominant follicle.`, [
  ['Dominant follicle [mm]', `Dominant follicle of [mm] mm in the ${side.toLowerCase()} ovary.`],
  ['Ruptured follicle', `Follicle in the ${side.toLowerCase()} ovary has ruptured (ovulation).`],
  ['Persistent unruptured follicle [mm]', `Persistent unruptured follicle in the ${side.toLowerCase()} ovary ([mm]).`],
  ['Multiple large follicles', `Multiple large follicles in the ${side.toLowerCase()} ovary — risk of hyperstimulation.`],
]];
const pleura = (side) => [`${side} pleura`, `No pleural effusion on the ${side.toLowerCase()}.`, [
  ['Effusion', `[Mild/Moderate/Large] ${side.toLowerCase()} pleural effusion.`],
  ['Loculated / septated', `Loculated ${side.toLowerCase()} pleural effusion — empyema to be considered.`],
  ['Pleural thickening', `${side} pleural thickening.`],
]];
const groin = (side) => [`${side} inguinal region`, `No hernia on the ${side.toLowerCase()} at rest or on straining.`, [
  ['Reducible hernia', `Reducible ${side.toLowerCase()} inguinal hernia containing [bowel/omentum].`],
  ['Irreducible hernia', `Irreducible ${side.toLowerCase()} inguinal hernia — surgical opinion.`],
  ['Lymph nodes', `${side} inguinal lymphadenopathy.`],
  ['Undescended testis', `Undescended ${side.toLowerCase()} testis in the inguinal canal.`],
]];

export default [
  // ── X-ray ──────────────────────────────────────────────────────────────────
  jointXray('xray-elbow', 'X-ray elbow', ['X-Ray Elbow'], 'elbow'),
  longBoneXray('xray-forearm', 'X-ray forearm', ['X-Ray Forearm', 'X-Ray Radius Ulna'], 'forearm'),
  longBoneXray('xray-humerus', 'X-ray arm (humerus)', ['X-Ray Humerus', 'X-Ray Arm'], 'arm'),
  longBoneXray('xray-femur', 'X-ray thigh (femur)', ['X-Ray Femur', 'X-Ray Thigh'], 'thigh'),
  longBoneXray('xray-leg', 'X-ray leg (tibia and fibula)', ['X-Ray Leg', 'X-Ray Tibia Fibula'], 'leg'),
  longBoneXray('xray-clavicle', 'X-ray clavicle', ['X-Ray Clavicle'], 'clavicle'),
  jointXray('xray-finger', 'X-ray finger / toe', ['X-Ray Finger', 'X-Ray Thumb', 'X-Ray Toe'], 'finger'),
  scan('xray-sacrum-coccyx', 'XRAY', 'X-ray sacrum and coccyx', ['X-Ray Sacrum Coccyx', 'X-Ray Coccyx', 'X-Ray Sacrum'], 'Normal radiograph of the sacrum and coccyx.', [
    ['Sacrum / coccyx', 'Sacrum and coccyx are normal in alignment and contour. No fracture.', [['Coccyx fracture', 'Fracture of the coccyx.'], ['Anterior angulation', 'Anterior angulation of the coccyx — may be a normal variant; correlate clinically.'], ['Sacral fracture', 'Sacral fracture — CT suggested.']]],
    ['SI joints', 'Sacro-iliac joints are normal.', [['Sacroiliitis', '[Right/Left/Bilateral] sacroiliitis — correlate clinically (HLA-B27).']]],
    SOFT,
  ]),
  scan('xray-si-joints', 'XRAY', 'X-ray sacro-iliac joints', ['X-Ray SI Joints', 'X-Ray Sacroiliac Joints'], 'Normal radiograph of the sacro-iliac joints.', [
    ['SI joints', 'Both sacro-iliac joints show normal joint space and margins.', [['Sclerosis', '[Right/Left/Bilateral] sacroiliitis (subchondral sclerosis) — correlate clinically (HLA-B27).'], ['Erosions / irregularity', '[Right/Left/Bilateral] sacroiliitis with erosions — MRI of the SI joints suggested.'], ['Ankylosis', 'Ankylosis of the sacro-iliac joints — ankylosing spondylitis to be considered.']]],
    ['Lower lumbar spine', 'Visualised lower lumbar spine is normal.', [['Degenerative changes', 'Degenerative changes in the lower lumbar spine.']]],
    ['Hips', 'Both hip joints are normal.', [['Osteoarthritis', 'Osteoarthritis of the hip.']]],
  ]),
  scan('xray-mastoid', 'XRAY', 'X-ray mastoids', ['X-Ray Mastoid', 'X-Ray Mastoids'], 'Both mastoids are normal.', [
    ['Mastoid air cells', 'Both mastoids are well pneumatised and clear.', [['Sclerotic', '[Right/Left/Bilateral] sclerotic mastoid — chronic mastoiditis.'], ['Clouding', '[Right/Left] mastoiditis.'], ['Cavity', '[Right/Left] mastoid cavity — cholesteatoma to be considered; CT temporal bone suggested.']]],
    ['Bony margins', 'Sinus plate and tegmen are intact.', [['Erosion', 'Bony erosion — CT temporal bone suggested.']]],
    ['Skull', 'Visualised skull is normal.', [['Not assessed', '']]],
  ]),
  scan('xray-nasal-bone', 'XRAY', 'X-ray nasal bones', ['X-Ray Nasal Bone', 'X-Ray Nasal Bones', 'X-Ray Nose'], 'No fracture of the nasal bones.', [
    ['Nasal bones', 'Nasal bones are intact. No fracture.', [['Undisplaced fracture', 'Undisplaced fracture of the nasal bones.'], ['Displaced fracture', 'Displaced fracture of the nasal bones — ENT opinion.']]],
    ['Nasal septum', 'Nasal septum is central.', [['Deviated', 'Deviated nasal septum.']]],
    ['Soft tissue', 'Soft tissues are normal.', [['Swelling', 'Soft tissue swelling over the nose.']]],
  ]),
  scan('xray-neck-lateral', 'XRAY', 'X-ray neck lateral (soft tissue)', ['X-Ray Neck Lateral', 'X-Ray Soft Tissue Neck', 'X-Ray Nasopharynx'], 'Normal soft tissue radiograph of the neck.', [
    ['Prevertebral soft tissue', 'Prevertebral soft tissue thickness is normal.', [['Thickened', 'Prevertebral soft tissue thickening — retropharyngeal collection to be excluded.']]],
    ['Airway', 'Airway is normal in calibre. Adenoids are not enlarged.', [['Adenoid hypertrophy', 'Adenoid hypertrophy with narrowing of the nasopharyngeal airway.'], ['Foreign body', 'Radio-opaque foreign body in the [ ].'], ['Swollen epiglottis', 'Swollen epiglottis — epiglottitis to be considered; urgent clinical correlation.']]],
    ['Cervical spine', 'Visualised cervical spine is normal.', [['Loss of lordosis', 'Loss of cervical lordosis.'], ['Degenerative changes', 'Cervical spondylosis.']]],
  ]),
  scan('xray-hsg', 'XRAY', 'Hysterosalpingography (HSG)', ['HSG', 'Hysterosalpingography', 'Hysterosalpingogram'], 'Normal uterine cavity with bilateral free peritoneal spill.', [
    ['Uterine cavity', 'Uterine cavity is normal in size, shape and outline. No filling defect.', [['Filling defect', 'Filling defect in the uterine cavity — polyp / fibroid / synechiae; hysteroscopy suggested.'], ['Uterine anomaly', '[Arcuate/Septate/Bicornuate] uterus — MRI or 3D ultrasound suggested.'], ['Unicornuate', 'Unicornuate uterus.']]],
    tube('Right'), tube('Left'),
    ['Cervical canal', 'Cervical canal is normal.', [['Irregular', 'Irregular cervical canal.']]],
  ], 'F'),
  scan('xray-ivp', 'XRAY', 'Intravenous pyelography (IVP)', ['IVP', 'IVU', 'Intravenous Pyelography', 'Intravenous Urography'], 'Normal intravenous pyelogram.', [
    ['Plain film', 'No radio-opaque calculus along the urinary tract.', [['Calculus', '[Right/Left] radio-opaque calculus.']]],
    ['Kidneys / excretion', 'Both kidneys show prompt and symmetrical excretion with normal pelvicalyceal systems.', [['Hydronephrosis', '[Right/Left] hydroureteronephrosis.'], ['Delayed excretion', 'Delayed excretion by the [right/left] kidney.'], ['Non-excreting kidney', 'Non-excreting [right/left] kidney.'], ['Duplex system', '[Right/Left] duplex collecting system.']]],
    ['Ureters', 'Both ureters are normal in course and calibre.', [['Ureteric calculus', '[Right/Left] ureteric calculus with obstruction.'], ['Stricture', '[Right/Left] ureteric stricture.']]],
    ['Urinary bladder', 'Urinary bladder is normal in outline with no filling defect. Post-void residue is insignificant.', [['Filling defect', 'Bladder filling defect — cystoscopy suggested.'], ['Significant residue', 'Significant post-void residue.']]],
  ]),

  // ── Ultrasound ─────────────────────────────────────────────────────────────
  scan('usg-follicular', 'USG', 'USG follicular study', ['Follicular Study', 'Follicular Monitoring', 'USG Follicular Study', 'Ovulation Study'], 'No dominant follicle on day [ ] of the cycle.', [
    ['Endometrium', 'Uterus is normal. Endometrial thickness [mm], [trilaminar/echogenic] pattern.', [['Thin endometrium', 'Thin endometrium.']]],
    follicleOvary('Right'), follicleOvary('Left'),
    ['Pouch of Douglas', 'No free fluid in the pouch of Douglas.', [['Free fluid', 'Free fluid in the pouch of Douglas (post-ovulatory).']]],
  ], 'F'),
  scan('usg-doppler-renal', 'USG', 'Doppler — renal arteries', ['Renal Doppler', 'Renal Artery Doppler', 'Doppler Renal'], 'Normal renal Doppler study. No evidence of renal artery stenosis.', [
    ['Kidneys', 'Both kidneys are normal in size and echotexture.', [['Small kidney', 'Small [right/left] kidney.'], ['Raised echoes', 'Bilateral renal parenchymal disease.']]],
    ['Main renal arteries', 'Both main renal arteries show normal flow with normal peak systolic velocities.', [['Stenosis', '[Right/Left] renal artery stenosis (haemodynamically significant) — CT angiography suggested.']]],
    ['Intrarenal flow', 'Intrarenal arteries show normal waveforms with a resistive index below 0.7.', [['Raised resistive index', 'Raised intrarenal resistive index — medical renal disease.'], ['Tardus-parvus waveform', 'Tardus-parvus waveform in the [right/left] kidney — proximal renal artery stenosis.']]],
    ['Renal veins', 'Both renal veins are patent.', [['Thrombosis', '[Right/Left] renal vein thrombosis.']]],
  ]),
  scan('usg-doppler-ll-arterial', 'USG', 'Doppler — lower limb arterial', ['Arterial Doppler Lower Limb', 'Lower Limb Arterial Doppler', 'Arterial Doppler'], 'Normal arterial Doppler study of the lower limb.', [
    ['Femoral arteries', 'Common femoral and superficial femoral arteries show normal triphasic flow. No plaque or stenosis.', [['Plaque, no stenosis', 'Atherosclerotic plaques without significant stenosis.'], ['Stenosis', 'Significant stenosis of the [ ] artery.'], ['Occlusion', 'Occlusion of the [ ] artery with distal reformation.']]],
    ['Popliteal artery', 'Popliteal artery shows normal triphasic flow.', [['Monophasic flow', 'Monophasic flow in the popliteal artery — proximal disease.'], ['Aneurysm [mm]', 'Popliteal artery aneurysm ([mm]).']]],
    ['Tibial arteries', 'Anterior and posterior tibial arteries show normal flow up to the ankle.', [['Damped flow', 'Damped flow in the tibial arteries — peripheral arterial disease.'], ['Absent flow', 'Absent flow in the [ ] artery.']]],
  ]),
  scan('usg-doppler-obstetric', 'USG', 'Doppler — obstetric (fetal)', ['Fetal Doppler', 'Obstetric Doppler', 'Colour Doppler Pregnancy', 'USG Obstetric Doppler'], 'Normal feto-placental and utero-placental Doppler study.', [
    ['Fetus', 'Single live intrauterine fetus. Liquor is adequate.', [['Growth lag', 'Fetal growth restriction.'], ['Oligohydramnios', 'Oligohydramnios.']]],
    ['Umbilical artery', 'Umbilical artery shows normal forward end-diastolic flow with a normal pulsatility index.', [['Raised PI', 'Raised umbilical artery PI — placental insufficiency; obstetric review.'], ['Absent end-diastolic flow', 'Absent end-diastolic flow in the umbilical artery — urgent obstetric review.'], ['Reversed end-diastolic flow', 'Reversed end-diastolic flow in the umbilical artery — urgent obstetric review.']]],
    ['Middle cerebral artery', 'Middle cerebral artery PI is normal. Cerebro-placental ratio is above 1.', [['Low PI (brain sparing)', 'Fetal brain sparing (low MCA PI, cerebro-placental ratio below 1) — obstetric review.']]],
    ['Uterine arteries', 'Both uterine arteries show a normal pulsatility index with no notching.', [['Raised PI / notching', 'Raised uterine artery PI with notching — risk of pre-eclampsia and growth restriction.']]],
    ['Ductus venosus', 'Ductus venosus shows a normal waveform.', [['Abnormal a-wave', 'Abnormal ductus venosus flow — urgent obstetric review.'], ['Not assessed', '']]],
  ], 'F'),
  scan('usg-chest', 'USG', 'USG chest (pleura)', ['USG Chest', 'USG Thorax', 'USG Pleura'], 'No pleural effusion.', [
    pleura('Right'), pleura('Left'),
    ['Lung', 'Visualised lung surface is normal.', [['Consolidation', 'Consolidation of the underlying lung.']]],
    ['Diaphragm', 'Both domes of the diaphragm move normally.', [['Reduced movement', 'Reduced diaphragmatic movement.']]],
  ]),
  scan('usg-inguinal', 'USG', 'USG inguinal region', ['USG Inguinal Region', 'USG Inguinoscrotal', 'USG Groin', 'USG Hernia'], 'No inguinal hernia on either side.', [
    groin('Right'), groin('Left'),
    ['Other', 'No collection or mass in the inguinal regions.', [['Collection [mm]', 'Collection in the inguinal region ([mm]).']]],
  ]),

  // ── CT ─────────────────────────────────────────────────────────────────────
  ctSpine('ct-c-spine', 'CT cervical spine', ['CT Cervical Spine', 'CT C Spine'], 'cervical', 'lordosis'),
  ctSpine('ct-d-spine', 'CT dorsal spine', ['CT Dorsal Spine', 'CT Thoracic Spine', 'CT D Spine'], 'dorsal', 'kyphosis'),
  scan('ct-neck', 'CT', 'CT neck', ['CT Neck', 'CECT Neck'], 'No significant abnormality in the neck.', [
    ['Pharynx / larynx', 'Nasopharynx, oropharynx, hypopharynx and larynx are normal. No mass.', [['Mass', 'Mass in the [ ] — biopsy suggested.'], ['Abscess', 'Deep neck space abscess — urgent ENT correlation.']]],
    ['Salivary glands', 'Parotid and submandibular glands are normal.', [['Sialadenitis', 'Sialadenitis.'], ['Mass', 'Salivary gland mass — FNAC suggested.']]],
    ['Thyroid', 'Thyroid gland is normal.', [['Nodule', 'Thyroid nodule — ultrasound correlation.'], ['Goitre', 'Multinodular goitre.']]],
    ['Lymph nodes', 'No significant cervical lymphadenopathy.', [['Reactive nodes', 'Reactive cervical lymph nodes.'], ['Necrotic nodes', 'Necrotic cervical lymphadenopathy — tuberculous / metastatic; FNAC suggested.']]],
    ['Vessels', 'Carotid and jugular vessels are normal.', [['Jugular thrombosis', 'Internal jugular vein thrombosis.']]],
    ['Airway / bones', 'Airway is patent. Visualised bones are normal.', [['Airway narrowing', 'Airway narrowing — urgent clinical correlation.']]],
  ]),
  scan('ct-temporal-bone', 'CT', 'CT temporal bones', ['CT Temporal Bone', 'HRCT Temporal Bone', 'CT Mastoid'], 'Normal CT of both temporal bones.', [
    ['External / middle ear', 'External auditory canals are clear. Middle ear cavities and ossicles are normal on both sides.', [['Middle ear soft tissue', 'Soft tissue in the [right/left] middle ear — chronic otitis media.'], ['Cholesteatoma', '[Right/Left] cholesteatoma with ossicular erosion — ENT opinion.']]],
    ['Mastoids', 'Both mastoids are well pneumatised and clear.', [['Sclerotic', '[Right/Left/Bilateral] chronic mastoiditis.'], ['Opacified', '[Right/Left] mastoiditis.'], ['Coalescent', 'Coalescent mastoiditis — urgent ENT correlation.']]],
    ['Inner ear', 'Cochlea, vestibule, semicircular canals and internal auditory canals are normal.', [['Anomaly', 'Inner ear anomaly — [ ].']]],
    ['Bony walls', 'Tegmen, sinus plate and facial canal are intact.', [['Tegmen erosion', 'Tegmen erosion — MRI suggested.'], ['Fracture', '[Longitudinal/Transverse] temporal bone fracture.']]],
  ]),
  scan('ct-orbit', 'CT', 'CT orbits', ['CT Orbit', 'CT Orbits'], 'Normal CT of both orbits.', [
    ['Globes', 'Both globes are normal in size and contour.', [['Proptosis', '[Right/Left/Bilateral] proptosis.'], ['Globe rupture', '[Right/Left] globe rupture — urgent ophthalmic opinion.']]],
    ['Muscles / optic nerve', 'Extraocular muscles and optic nerves are normal.', [['Muscle enlargement', 'Extraocular muscle enlargement — thyroid eye disease.'], ['Optic nerve lesion', 'Optic nerve lesion — MRI suggested.']]],
    ['Orbital fat / lacrimal glands', 'Retro-orbital fat and lacrimal glands are normal.', [['Mass', 'Orbital mass — MRI / biopsy.'], ['Cellulitis / abscess', 'Orbital cellulitis — urgent ophthalmic correlation.']]],
    ['Bony orbit', 'Bony orbital walls are intact.', [['Blow-out fracture', '[Right/Left] orbital floor blow-out fracture.'], ['Foreign body', 'Intra-orbital foreign body.']]],
  ]),
  scan('ct-face', 'CT', 'CT face', ['CT Face', 'CT Face 3D', 'CT Facial Bones'], 'No fracture of the facial bones.', [
    ['Facial bones', 'Facial bones are intact. No fracture.', [['Nasal bone fracture', 'Nasal bone fracture.'], ['Zygomatic fracture', '[Right/Left] zygomatico-maxillary complex fracture.'], ['Mandible fracture', 'Mandibular fracture at the [ ].'], ['Le Fort fracture', 'Le Fort type [I/II/III] fracture.']]],
    ['Orbits', 'Orbital walls and globes are normal.', [['Orbital floor fracture', '[Right/Left] orbital floor fracture.']]],
    ['Sinuses', 'Paranasal sinuses are clear.', [['Haemosinus', 'Haemosinus.'], ['Sinusitis', 'Paranasal sinusitis.']]],
    ['TM joints / soft tissue', 'Temporomandibular joints are normal. No soft tissue haematoma.', [['TM joint dislocation', 'Temporomandibular joint dislocation.'], ['Haematoma', 'Soft tissue haematoma.']]],
  ]),

  // ── MRI ────────────────────────────────────────────────────────────────────
  scan('mri-d-spine', 'MRI', 'MRI dorsal spine', ['MRI Dorsal Spine', 'MRI Thoracic Spine', 'MRI D Spine'], 'No significant abnormality in the dorsal spine.', [
    ['Alignment / vertebrae', 'Normal dorsal kyphosis. Vertebral bodies are normal in height and marrow signal.', [['Compression fracture', '[Acute/Old] [ ] compression fracture.'], ['Marrow lesion', 'Vertebral marrow lesion — [infective/neoplastic]; correlate.'], ['Spondylodiscitis', 'Spondylodiscitis at [ ] with paravertebral collection — tuberculous vs. pyogenic.']]],
    ['Discs', 'Dorsal intervertebral discs are normal.', [['Disc bulge', 'Disc bulge at [ ].'], ['Protrusion', 'Disc protrusion at [ ] indenting the cord.']]],
    ['Cord', 'Dorsal cord is normal in calibre and signal. Conus ends at a normal level.', [['Cord compression', 'Cord compression at [ ] — neurosurgical opinion.'], ['Cord signal change', 'Cord signal change at [ ] — myelitis / demyelination; neurology correlation.'], ['Syrinx', 'Syrinx.']]],
    ['Paraspinal', 'Paraspinal soft tissues are normal.', [['Collection', 'Paraspinal collection.']]],
  ]),
  scan('mri-mrcp', 'MRI', 'MRCP', ['MRCP', 'MR Cholangiopancreatography', 'MRI MRCP'], 'Normal MRCP.', [
    ['Gall bladder', 'Gall bladder is normal. No calculus.', [['Calculi', 'Cholelithiasis.'], ['Post-cholecystectomy', '']]],
    ['CBD', 'CBD is normal in calibre with no filling defect.', [['Calculus [mm]', 'Choledocholithiasis ([mm]) with upstream dilatation.'], ['Stricture', 'CBD stricture at [ ] — [benign/malignant]; ERCP suggested.'], ['Dilated, no cause seen', 'Dilated CBD without an obstructing lesion.']]],
    ['Intrahepatic ducts', 'Intrahepatic biliary radicles are not dilated.', [['Dilated', 'Intrahepatic biliary dilatation.'], ['Hilar block', 'Hilar biliary obstruction — cholangiocarcinoma to be excluded.']]],
    ['Pancreas / pancreatic duct', 'Pancreas and main pancreatic duct are normal.', [['Dilated duct', 'Dilated main pancreatic duct.'], ['Chronic pancreatitis', 'Chronic pancreatitis.'], ['Pancreas divisum', 'Pancreas divisum.'], ['Cystic lesion [mm]', 'Pancreatic cystic lesion ([mm]) — follow-up.']]],
    ['Liver', 'Liver is normal.', [['Focal lesion', 'Focal liver lesion — dynamic MRI suggested.']]],
  ]),
  scan('mri-hip', 'MRI', 'MRI hips', ['MRI Hip', 'MRI Both Hips', 'MRI Hip Joint'], 'No significant abnormality in the hips.', [
    ['Femoral heads', 'Both femoral heads are normal in contour and marrow signal.', [['Avascular necrosis', 'Avascular necrosis of the [right/left] femoral head.'], ['Bilateral avascular necrosis', 'Bilateral avascular necrosis of the femoral heads.'], ['Fracture', '[Right/Left] femoral neck fracture.'], ['Marrow oedema', 'Bone marrow oedema of the [right/left] femoral head — transient osteoporosis vs. early avascular necrosis.']]],
    ['Joints', 'Joint spaces are preserved. No effusion.', [['Effusion', '[Right/Left] hip joint effusion.'], ['Osteoarthritis', 'Osteoarthritis of the [right/left] hip.'], ['Synovitis', 'Synovitis — infective / inflammatory; correlate.']]],
    ['Labrum', 'Acetabular labrum is normal.', [['Labral tear', '[Right/Left] acetabular labral tear.']]],
    ['SI joints / pelvis', 'Sacro-iliac joints and pelvic bones are normal.', [['Sacroiliitis', 'Active sacroiliitis.']]],
    ['Muscles / tendons', 'Muscles and tendons around the hips are normal.', [['Bursitis / tendinopathy', 'Trochanteric bursitis / gluteal tendinopathy.']]],
  ]),
  scan('mri-ankle', 'MRI', 'MRI ankle', ['MRI Ankle', 'MRI Ankle Joint'], 'No significant abnormality in the ankle.', [
    ['Ligaments', 'Lateral and medial ligament complexes are intact.', [['ATFL injury', 'Anterior talofibular ligament [sprain/tear].'], ['Deltoid injury', 'Deltoid ligament injury.']]],
    ['Tendons', 'Achilles, peroneal and tibialis tendons are normal.', [['Achilles tendinopathy', 'Achilles tendinopathy.'], ['Achilles tear', '[Partial/Complete] Achilles tendon tear.'], ['Peroneal tenosynovitis', 'Peroneal tenosynovitis.']]],
    ['Bones / cartilage', 'No fracture or marrow oedema. Talar dome cartilage is intact.', [['Osteochondral lesion', 'Osteochondral lesion of the talar dome.'], ['Stress fracture', 'Stress fracture of the [ ].'], ['Bone contusion', 'Bone contusion.']]],
    ['Joint', 'No significant joint effusion.', [['Effusion', 'Ankle joint effusion.']]],
    ['Plantar fascia', 'Plantar fascia is normal.', [['Plantar fasciitis', 'Plantar fasciitis.']]],
  ]),
  scan('mri-pituitary', 'MRI', 'MRI pituitary', ['MRI Pituitary', 'MRI Sella'], 'Normal MRI of the pituitary gland.', [
    ['Pituitary gland', 'Pituitary gland is normal in size and signal with normal enhancement.', [['Microadenoma [mm]', 'Pituitary microadenoma ([mm]).'], ['Macroadenoma [mm]', 'Pituitary macroadenoma ([mm]) — endocrine and neurosurgical opinion.'], ['Empty sella', 'Partially empty sella.'], ['Rathke cleft cyst', 'Rathke cleft cyst (likely).']]],
    ['Stalk / chiasm', 'Pituitary stalk is central. Optic chiasm is not compressed.', [['Chiasm compression', 'Optic chiasm compression — visual field testing.'], ['Stalk deviation', '']]],
    ['Cavernous sinuses', 'Cavernous sinuses are normal.', [['Invasion', '[Right/Left] cavernous sinus invasion.']]],
    ['Brain', 'Visualised brain is unremarkable.', [['Other finding', '']]],
  ]),
];
