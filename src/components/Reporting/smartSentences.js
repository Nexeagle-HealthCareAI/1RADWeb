/**
 * Full sentences for the findings picked most often.
 *
 * Key: "<group>|<part>|<name on the button>". A finding without an entry here
 * writes the name on its button with its values, which is correct but terse.
 * Boxes: [mm] [cm] a size, [Side]/[side] right or left, [a/b] a choice.
 */
const U = (part, map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [`USG|${part}|${k}`, v]));
const X = (part, map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [`XRAY|${part}|${k}`, v]));

export default {
  ...U('Liver', {
    'Fatty, grade I': 'Liver is normal in size and shows mildly increased echogenicity, consistent with grade I fatty change. No focal lesion. Intrahepatic biliary radicles are not dilated.',
    'Fatty, grade II': 'Liver shows moderately increased echogenicity with slight blurring of the vessel walls, consistent with grade II fatty change. No focal lesion. Intrahepatic biliary radicles are not dilated.',
    'Fatty, grade III': 'Liver shows markedly increased echogenicity with poor visualisation of the vessel walls and diaphragm, consistent with grade III fatty change. No focal lesion is seen.',
    'Hepatomegaly': 'Liver is enlarged with normal echotexture. No focal lesion. Intrahepatic biliary radicles are not dilated.',
    'Simple cyst [mm]': 'Liver shows a simple cyst measuring [mm] mm. The rest of the liver is normal in size and echotexture.',
    'Haemangioma [mm]': 'Liver shows a well-defined echogenic lesion measuring [mm] mm, likely a haemangioma. The rest of the liver is normal.',
    'Focal lesion, indeterminate [mm]': 'Liver shows a focal lesion measuring [mm] mm, indeterminate on ultrasound.',
    'Coarse / cirrhotic': 'Liver shows coarse echotexture with an irregular surface, in keeping with chronic liver parenchymal disease.',
    'Dilated IHBR': 'Intrahepatic biliary radicles are dilated. Liver is otherwise normal in size and echotexture.',
  }),
  ...U('Gall bladder', {
    'Single calculus [mm]': 'Gall bladder shows a single calculus measuring [mm] mm. The wall is normal.',
    'Multiple calculi': 'Gall bladder shows multiple calculi. The wall is normal.',
    'Calculi + wall thickening': 'Gall bladder shows calculi with wall thickening.',
    'Wall thickening only': 'Gall bladder wall is thickened. No calculus.',
    'Sludge': 'Gall bladder shows sludge. No calculus.',
    'Polyp [mm]': 'Gall bladder shows a polyp measuring [mm] mm. No calculus.',
    'Contracted': 'Gall bladder is contracted and could not be assessed fully.',
    'Post-cholecystectomy': 'Gall bladder is not seen: post-cholecystectomy status.',
  }),
  ...U('CBD', {
    'Dilated [mm]': 'CBD is dilated, measuring [mm] mm. No calculus is seen in the visualised part.',
    'Dilated with calculus [mm]': 'CBD is dilated and shows a calculus measuring [mm] mm.',
    'Portal vein dilated': 'CBD is not dilated. Portal vein is dilated.',
  }),
  ...U('Pancreas', {
    'Bulky / oedematous': 'Pancreas is bulky and hypoechoic.',
    'Chronic pancreatitis': 'Pancreas shows parenchymal calcifications with a dilated main pancreatic duct.',
    'Pseudocyst [mm]': 'A cystic collection measuring [mm] mm is seen in relation to the pancreas, likely a pseudocyst.',
    'Mass [mm]': 'Pancreas shows a mass measuring [mm] mm.',
    'Not well seen': 'Pancreas is obscured by bowel gas and could not be assessed fully.',
  }),
  ...U('Spleen', {
    'Splenomegaly [cm]': 'Spleen is enlarged, measuring [cm] cm, with normal echotexture.',
    'Focal lesion [mm]': 'Spleen shows a focal lesion measuring [mm] mm.',
    'Splenic calcifications': 'Spleen is normal in size and shows a few calcified foci.',
  }),
  ...U('Kidneys', {
    'Right calculus [mm]': 'Right kidney shows a calculus measuring [mm] mm. No hydronephrosis. Left kidney is normal.',
    'Left calculus [mm]': 'Left kidney shows a calculus measuring [mm] mm. No hydronephrosis. Right kidney is normal.',
    'Bilateral calculi': 'Both kidneys show calculi. No hydronephrosis.',
    'Hydronephrosis [R/L]': '[Side] kidney shows hydronephrosis with a dilated upper ureter.',
    'Raised echoes (CKD)': 'Both kidneys show raised cortical echogenicity with reduced corticomedullary differentiation.',
    'Simple cyst [mm]': 'A simple cortical cyst measuring [mm] mm is seen in the kidney. Both kidneys are otherwise normal.',
    'Complex cyst / mass [mm]': '[Side] kidney shows a complex cystic or solid lesion measuring [mm] mm.',
    'Small kidney [R/L]': '[Side] kidney is small with a thinned cortex.',
    'Angiomyolipoma [mm]': 'An echogenic cortical lesion measuring [mm] mm is seen in the kidney, likely an angiomyolipoma.',
  }),
  ...U('Ureters', {
    'VUJ calculus [R/L] [mm]': '[Side] vesico-ureteric junction shows a calculus measuring [mm] mm with dilatation of the ureter above it.',
    'Upper ureteric calculus [R/L] [mm]': '[Side] upper ureter shows a calculus measuring [mm] mm with dilatation above it.',
  }),
  ...U('Urinary bladder', {
    'Wall thickening': 'Urinary bladder wall is diffusely thickened. No calculus or mass.',
    'Calculus [mm]': 'Urinary bladder shows a calculus measuring [mm] mm.',
    'Mass [mm]': 'Urinary bladder shows a mass measuring [mm] mm.',
    'Trabeculated / PVR': 'Urinary bladder wall is trabeculated with significant post-void residue.',
    'Poorly distended': 'Urinary bladder is poorly distended and could not be assessed fully.',
  }),
  ...U('Prostate', {
    'Grade I enlargement': 'Prostate is enlarged (grade I) with normal echotexture.',
    'Grade II enlargement': 'Prostate is enlarged (grade II) with normal echotexture.',
    'Grade III enlargement': 'Prostate is enlarged (grade III).',
    'Calcifications': 'Prostate is normal in size and shows a few calcifications.',
  }),
  ...U('Uterus', {
    'Fibroid [mm]': 'Uterus shows a fibroid measuring [mm] mm.',
    'Multiple fibroids': 'Uterus is enlarged and shows multiple fibroids.',
    'Bulky uterus': 'Uterus is bulky with normal echotexture.',
    'Adenomyosis': 'Uterus is bulky with heterogeneous myometrium, in keeping with adenomyosis.',
    'Thickened endometrium [mm]': 'Endometrium is thickened, measuring [mm] mm.',
    'Endometrial collection': 'A collection is seen within the endometrial cavity.',
    'IUCD in situ': 'Uterus is normal in size. An IUCD is seen in the endometrial cavity.',
    'Post-hysterectomy': 'Uterus is not seen: post-hysterectomy status.',
    'Retroverted': 'Uterus is retroverted, normal in size and echotexture.',
  }),
  ...U('Ovaries / adnexa', {
    'Simple cyst [R/L] [mm]': '[Side] ovary shows a simple cyst measuring [mm] mm.',
    'Haemorrhagic cyst [R/L] [mm]': '[Side] ovary shows a cyst with internal echoes measuring [mm] mm, likely haemorrhagic.',
    'Endometrioma [R/L] [mm]': '[Side] ovary shows a cyst with low-level internal echoes measuring [mm] mm, likely an endometrioma.',
    'Dermoid [R/L] [mm]': '[Side] ovary shows an echogenic lesion measuring [mm] mm, likely a dermoid.',
    'Polycystic morphology': 'Both ovaries are enlarged with multiple small peripheral follicles.',
    'Complex mass [R/L] [mm]': '[Side] adnexa shows a complex mass measuring [mm] mm.',
    'Not visualised': 'Ovaries could not be seen separately.',
  }),
  ...U('Free fluid', {
    'Minimal pelvic': 'Minimal free fluid is seen in the pelvis.',
    'Mild': 'Mild free fluid is seen in the abdomen.',
    'Moderate / gross': '[Moderate/Gross] free fluid is seen in the abdomen.',
    'Loculated collection [mm]': 'A loculated collection measuring [mm] mm is seen.',
  }),
  ...U('Bowel / other', {
    'Appendix [mm]': 'Appendix is thickened and non-compressible, measuring [mm] mm in diameter.',
    'Mesenteric nodes': 'A few enlarged mesenteric lymph nodes are seen.',
    'Bowel wall thickening': 'Bowel wall thickening is seen.',
  }),
  ...U('Pleural bases', {
    'Effusion [R/L]': '[Side] pleural effusion is seen at the lung base.',
  }),

  ...X('Lung fields', {
    'Consolidation [R/L] [zone]': 'Consolidation is seen in the [side] [zone] zone.',
    'Nodule [mm]': 'A pulmonary nodule measuring [mm] mm is seen in the [side] lung.',
    'Mass': 'A mass is seen in the [side] lung.',
    'Fibrosis / old TB': 'Fibrotic opacities are seen in the [side] upper zone.',
    'Cavity': 'A cavitary lesion is seen.',
    'Reticular / interstitial': 'Reticular opacities are seen in both lung fields.',
    'Hyperinflation': 'Both lung fields are hyperinflated with flattened domes of the diaphragm.',
    'Pneumothorax [R/L]': '[Side] pneumothorax is seen.',
    'Miliary': 'Multiple tiny nodular opacities are seen throughout both lung fields.',
  }),
  ...X('Pleura', {
    'Effusion [R/L]': '[Side] costophrenic angle is blunted, in keeping with pleural effusion.',
    'Bilateral effusion': 'Both costophrenic angles are blunted, in keeping with bilateral pleural effusions.',
    'Pleural thickening': '[Side] pleural thickening is seen.',
  }),
  ...X('Heart / mediastinum', {
    'Cardiomegaly': 'Cardiac size is enlarged (CTR more than 0.5). Mediastinal contours are normal.',
    'Mediastinal widening': 'Mediastinum is widened.',
    'Hilar prominence': 'Hilar shadows are prominent.',
    'Tracheal shift': 'Trachea is shifted from the midline.',
  }),
  ...X('Diaphragm', {
    'Elevated hemidiaphragm': '[Side] dome of the diaphragm is elevated.',
    'Free gas': 'Free gas is seen under the diaphragm.',
  }),
  ...X('Bones / soft tissue', {
    'Rib fracture': '[Side] rib fracture is seen.',
    'Degenerative spine': 'Degenerative changes are seen in the visualised spine.',
    'Surgical emphysema': 'Subcutaneous emphysema is seen in the chest wall.',
  }),
};
