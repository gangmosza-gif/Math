"""Generates the ChatGPT prompt batches and the expected-image list from one master list.

    python3 illustrations/build_prompts.py

Writes:
  illustrations/prompts.json            every image: file name, batch, style, size, background, Thai name, keywords
  illustrations/batches/batch-XX-*.md   copy-paste prompts, at most 10 per batch (one image per prompt)
"""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- styles (repeated in full in every prompt so nothing drifts)
STYLES = {
    'S1': {
        'th': 'ลายเส้นน่ารัก (doodle)',
        'en': ('Cute hand-drawn doodle illustration. Thick, slightly uneven black outlines (about 6 px at 1024 px). '
               'Flat pastel fills only from this palette: cream #FFF4D6, mint #BDE7D2, sky blue #AFD8F2, peach #F9C7A8, '
               'lilac #D8C8F0, butter yellow #FBE38E, coral #F28B82, plus black for outlines. No gradients, no realistic shading, '
               'at most one flat darker shadow shape per object. Friendly, simple, rounded shapes. '
               'People have simple round faces with dot eyes and simple mitten-like hands.'),
    },
    'S2': {
        'th': 'แฟลตมีพื้นผิว (flat grain)',
        'en': ('Flat vector illustration with a subtle grain / risograph texture. No outlines. Natural muted palette: '
               'olive green #8DA65B, deep green #3F6B3A, warm sand #F2DDB6, terracotta #D9734E, dusty blue #7FA7C9, '
               'soft pink #EBA5B8, cream #FBF3E4, charcoal #2E2E2E. Simple geometric shapes, gentle textured shading, '
               'calm and warm mood. People are simplified with small features and natural Southeast Asian skin tones.'),
    },
    'S3': {
        'th': '3 มิติ (3D clay)',
        'en': ('Glossy 3D clay render. Soft rounded shapes, smooth plastic material, soft studio lighting from the top left, '
               'gentle soft shadow directly under the object, vibrant but soft colours (violet #8B5CF6, pink #F472B6, '
               'sky #38BDF8, yellow #FACC15, mint #34D399, orange #FB923C). Cute, chunky proportions.'),
    },
    'S4': {
        'th': 'แบนองค์กร (corporate flat)',
        'en': ('Modern corporate flat vector illustration. No outlines. Clean geometric shapes with at most one slightly darker flat tone '
               'per colour for shading, no gradients, no texture. Palette: navy #0B2545, royal blue #1D4ED8, sky blue #60A5FA, '
               'teal #14B8A6, light grey #E5E7EB, white #FFFFFF, warm gold accent #F5B700, plus natural Southeast Asian skin tones '
               'and dark hair. Professional, calm, trustworthy mood suitable for a bank. People have realistic adult proportions '
               '(not chibi, not cartoon kids), simple minimal faces (small dot eyes, a small smile, no detailed features) and neat '
               'clothes without any logo.'),
    },
    'S5': {
        'th': 'ไอคอนสองโทน (duotone icon)',
        'en': ('Flat duotone icon illustration. Simple bold geometric shapes, rounded corners, no outlines, no gradients, no shadows, '
               'no texture. Use only: navy #0B2545, royal blue #1D4ED8, light blue #BFDBFE and one small warm gold accent #F5B700. '
               'Front view or a simple three-quarter view, clean and minimal like a professional banking app icon set.'),
    },
    'S6': {
        'th': 'การ์ตูนมีรายละเอียด (detailed cartoon)',
        'en': ('Detailed modern editorial cartoon illustration. Realistic adult body proportions and natural relaxed poses, '
               'natural faces with clear eyes, eyebrows, nose and mouth, individual hairstyles, natural Thai and Southeast Asian '
               'skin tones. Clothing has visible detail: fabric folds, patterns, aprons, sleeves, shoes and small accessories. '
               'Every person looks like a different real individual (different age, body shape, hairstyle and outfit). '
               'Clean thin dark-brown outlines, flat colours with one soft cel-shading tone, no gradients, no texture noise. '
               'Warm natural palette: terracotta, mustard yellow, leaf green, sky blue, cream, warm brown. Friendly, lively, real everyday Thai life.'),
    },
    'S7': {
        'th': 'มินิมอลเรียบหรู (minimal elegant)',
        'en': ('Minimal elegant flat illustration. Very few simple shapes, generous empty space, no outlines, no gradients, no texture, '
               'no shading. People are simplified and graceful with slightly elongated proportions and faceless heads (no eyes, '
               'no mouth drawn), simple clean clothing silhouettes, hair as one smooth shape. Muted refined palette only: deep navy #1E293B, '
               'warm sand #E7D8C9, terracotta #C2703D, sage green #8FA68E, soft cream #F5EFE6, muted gold #C9A227 '
               '(at most five colours in one image). Calm, premium and sophisticated, like a high-end lifestyle brand.'),
    },
}
# anchors (style reference images) for each style live in this batch
ANCHOR_BATCH = {'S1': '00', 'S2': '00', 'S3': '00', 'S4': '33', 'S5': '33', 'S6': '55', 'S7': '55'}

STICKER_RULES = ('Exactly ONE subject (or exactly the people listed), centred, the whole subject fully visible with an empty margin '
                 'of at least 10% on every side. Transparent background (PNG with alpha channel). If transparency is not possible, '
                 'use a plain pure white #FFFFFF background. Do NOT draw: any text, letters, numbers, words, Thai or English '
                 'characters, logos, brand marks, watermark, signature, frame, border, ground line, or a checkerboard pattern.')
SCENE_RULES = ('Full-bleed scene that fills the whole canvas edge to edge. {space} Keep every important element away from the outer 8% '
               'of the canvas (it may be cropped). Do NOT draw: any text, letters, numbers, words, Thai or English characters, '
               'signs with writing, logos, brand marks, watermark or signature.')
SIZE = {'1:1': '1024×1024 (square)', '3:2': '1536×1024 (landscape)', '2:3': '1024×1536 (portrait)'}

THAI_SCHOOL = ('Thai school uniform: white short-sleeved shirt, navy blue shorts for boys or navy blue pleated knee-length skirt for girls, '
               'black shoes and white socks')
BOY = 'Thai school uniform for a boy: white short-sleeved shirt, navy blue shorts, black shoes and white socks'
GIRL = 'Thai school uniform for a girl: white short-sleeved blouse, navy blue pleated knee-length skirt, black shoes and white socks'

# ---------------------------------------------------------------- master list
# (batch title, style, category key, Thai category, items)
# item: (slug, Thai name, subject description, aspect='1:1', kind='sticker' | 'scene', empty-space note for scenes)
B = []
def batch(title, style, cat, cat_th, items):
    B.append((title, style, cat, cat_th, items))

batch('ภาพตั้งต้นกำหนดสไตล์ (ทำก่อนทุกชุด)', 'MIX', 'anchor', 'ภาพตั้งต้น', [
    ('S1|anchor-student-girl', 'นักเรียนหญิงโบกมือ', f'A cheerful Thai schoolgirl waving one hand, standing, full body. {GIRL}.'),
    ('S1|anchor-laptop', 'แล็ปท็อป', 'An open laptop computer seen from a three-quarter angle with a blank light-blue screen.'),
    ('S1|anchor-potted-plant', 'ต้นไม้ในกระถาง', 'A small leafy green plant in a round terracotta pot.'),
    ('S1|anchor-sun', 'ดวงอาทิตย์', 'A round sun with short rounded rays and a small smile.'),
    ('S2|anchor-mango', 'มะม่วง', 'One ripe yellow mango with a small green leaf on the stem.'),
    ('S2|anchor-lotus', 'ดอกบัว', 'One pink lotus flower in full bloom with two round lotus leaves.'),
    ('S2|anchor-mountain-scene', 'ฉากภูเขาและทะเลสาบ', 'A calm landscape: green layered mountains, a blue lake, a few trees, warm sky.', '3:2', 'scene', 'Leave the upper third of the sky empty and calm for a title.'),
    ('S3|anchor-star', 'ดาว 3 มิติ', 'A chunky five-pointed yellow star.'),
    ('S3|anchor-gift', 'กล่องของขวัญ 3 มิติ', 'A gift box with a ribbon bow, violet box with pink ribbon.'),
    ('S3|anchor-trophy', 'ถ้วยรางวัล 3 มิติ', 'A golden trophy cup with two handles on a small round base, no engraving.'),
])

batch('นักเรียน ท่าทางต่าง ๆ', 'S1', 'students', 'นักเรียน', [
    ('boy-waving', 'นักเรียนชายโบกมือ', f'A Thai schoolboy waving and smiling, full body. {BOY}.'),
    ('girl-reading', 'นักเรียนหญิงอ่านหนังสือ', f'A Thai schoolgirl sitting cross-legged reading an open book (blank pages). {GIRL}.'),
    ('boy-raise-hand', 'นักเรียนชายยกมือ', f'A Thai schoolboy eagerly raising one hand to answer, full body. {BOY}.'),
    ('girl-writing', 'นักเรียนหญิงเขียนหนังสือ', f'A Thai schoolgirl sitting at a small desk writing in a notebook with a pencil. {GIRL}.'),
    ('two-high-five', 'นักเรียนสองคนแปะมือ', f'Exactly two Thai students, a boy and a girl, giving each other a high five, full body. {THAI_SCHOOL}.'),
    ('boy-backpack', 'นักเรียนชายสะพายกระเป๋า', f'A Thai schoolboy walking happily with a backpack on both shoulders, full body. {BOY}.'),
    ('girl-certificate', 'นักเรียนหญิงถือเกียรติบัตร', f'A proud Thai schoolgirl holding a blank certificate paper with a small ribbon seal. {GIRL}.'),
    ('boy-thinking', 'นักเรียนชายกำลังคิด', f'A Thai schoolboy with one hand on his chin thinking, a small empty thought bubble above his head. {BOY}.'),
    ('girl-laptop', 'นักเรียนหญิงใช้แล็ปท็อป', f'A Thai schoolgirl sitting and typing on a laptop with a blank screen. {GIRL}.'),
    ('three-cheering', 'นักเรียนสามคนดีใจ', f'Exactly three Thai students jumping and cheering with arms up, full body. {THAI_SCHOOL}.'),
])
batch('ครูและบุคคลในโรงเรียน', 'S1', 'school-people', 'ครูและโรงเรียน', [
    ('teacher-woman-board', 'ครูผู้หญิงชี้กระดาน', 'A friendly female Thai teacher in a light-blue blouse and dark knee-length skirt pointing at a small blank green chalkboard.'),
    ('teacher-man-book', 'ครูผู้ชายถือหนังสือ', 'A friendly male Thai teacher in a white shirt, dark trousers and glasses, holding an open book.'),
    ('teacher-with-student', 'ครูกับนักเรียน', f'Exactly two people: a female teacher kneeling beside a young student and smiling. Student wears {THAI_SCHOOL}.'),
    ('librarian-books', 'บรรณารักษ์ถือหนังสือ', 'A smiling woman carrying a tall stack of colourful books.'),
    ('principal', 'ผู้อำนวยการ', 'A kind middle-aged man in a dark suit and tie standing with hands clasped, full body.'),
    ('parent-child', 'ผู้ปกครองกับลูก', f'Exactly two people: a mother holding hands with her young child walking to school. Child wears {THAI_SCHOOL}.'),
    ('graduate', 'บัณฑิตรับปริญญา', 'A happy graduate in a plain dark graduation gown and square cap holding a rolled diploma with a ribbon.'),
    ('student-running', 'นักเรียนวิ่ง', 'A Thai student in a plain sports T-shirt and shorts running, full body, dynamic pose.'),
])
batch('อุปกรณ์การเรียน ชุด 1', 'S1', 'supplies', 'อุปกรณ์การเรียน', [
    ('pencil', 'ดินสอ', 'One yellow pencil with a pink eraser tip, lying diagonally.'),
    ('eraser', 'ยางลบ', 'One rectangular pink eraser.'),
    ('ruler', 'ไม้บรรทัด', 'One wooden ruler with simple tick marks (no numbers), lying diagonally.'),
    ('open-book', 'หนังสือเปิด', 'One open book with blank pages.'),
    ('book-stack', 'กองหนังสือ', 'A neat stack of four closed books with different coloured covers (no titles).'),
    ('notebook', 'สมุดจด', 'A spiral notebook with a blank cover.'),
    ('backpack', 'กระเป๋านักเรียน', 'A school backpack with two straps and a front pocket.'),
    ('scissors', 'กรรไกร', 'A pair of scissors with round handles, slightly open.'),
    ('glue', 'กาวแท่ง', 'One glue stick with its cap beside it.'),
    ('crayons', 'สีเทียน', 'Five crayons of different colours fanned out.'),
])
batch('อุปกรณ์การเรียน ชุด 2', 'S1', 'supplies', 'อุปกรณ์การเรียน', [
    ('globe', 'ลูกโลก', 'A desk globe on a stand showing simple continent shapes.'),
    ('microscope', 'กล้องจุลทรรศน์', 'A school microscope.'),
    ('test-tubes', 'หลอดทดลอง', 'A small rack with three test tubes containing coloured liquids.'),
    ('calculator', 'เครื่องคิดเลข', 'A calculator with a blank screen and plain buttons (no symbols on buttons).'),
    ('abacus', 'ลูกคิด', 'A wooden abacus with colourful beads.'),
    ('magnifier', 'แว่นขยาย', 'A magnifying glass with a round lens and a handle.'),
    ('paint-palette', 'จานสี', 'An artist paint palette with blobs of paint and a brush.'),
    ('school-bus', 'รถโรงเรียน', 'A yellow school bus seen from the side (no writing on it).'),
    ('alarm-clock', 'นาฬิกาปลุก', 'A round twin-bell alarm clock with plain dots instead of numbers.'),
    ('pencil-cup', 'กล่องใส่ดินสอ', 'A pencil cup holding pencils, a ruler and a brush.'),
])
batch('สัญลักษณ์วิชาเรียน', 'S1', 'subjects', 'วิชาเรียน', [
    ('math', 'คณิตศาสตร์', 'Four large math symbols plus, minus, multiply and divide drawn as chunky shapes in a 2×2 group.'),
    ('science', 'วิทยาศาสตร์', 'A simple atom model with an oval orbit and a flask beside it.'),
    ('language', 'ภาษา', 'Two overlapping empty speech bubbles in different colours.'),
    ('art', 'ศิลปะ', 'A small easel with a blank canvas and a paintbrush.'),
    ('music', 'ดนตรี', 'An acoustic guitar with two floating musical note symbols.'),
    ('pe', 'พลศึกษา', 'A football, a basketball and a whistle grouped together.'),
    ('social', 'สังคมศึกษา', 'A generic Thai-style temple roof silhouette with a small tree (not a real specific temple).'),
    ('computing', 'คอมพิวเตอร์', 'A desktop computer with a blank screen, keyboard and mouse.'),
    ('health', 'สุขศึกษา', 'A red apple next to a heart shape.'),
    ('reading', 'การอ่าน', 'An open book with a small sprout growing from the pages.'),
])
batch('ของตกแต่งห้องเรียน', 'S1', 'class-decor', 'ตกแต่งห้องเรียน', [
    ('chalkboard', 'กระดานดำ', 'A blank green chalkboard with a wooden frame on a stand.', '3:2'),
    ('whiteboard', 'ไวท์บอร์ด', 'A blank whiteboard on a stand with a marker tray.', '3:2'),
    ('bulletin-board', 'บอร์ดประกาศ', 'A cork bulletin board with three blank pinned papers and a sticky note.', '3:2'),
    ('star-reward', 'ดาวรางวัล', 'A shiny gold star sticker with a small ribbon.'),
    ('medal', 'เหรียญรางวัล', 'A gold medal on a red ribbon, plain face.'),
    ('trophy', 'ถ้วยรางวัล', 'A gold trophy cup, plain without engraving.'),
    ('idea-bulb', 'หลอดไฟไอเดีย', 'A glowing light bulb with short shine lines.'),
    ('speech-bubble', 'กล่องคำพูด', 'One empty rounded speech bubble.'),
    ('thought-bubble', 'กล่องความคิด', 'One empty cloud-shaped thought bubble with two small circles.'),
    ('rocket', 'จรวด', 'A small cartoon rocket launching with a puff of smoke.'),
])
batch('คนทำงาน', 'S1', 'work-people', 'คนทำงาน', [
    ('woman-laptop', 'ผู้หญิงทำงานกับแล็ปท็อป', 'A young woman sitting at a desk working on a laptop with a blank screen.'),
    ('man-presenting', 'ผู้ชายนำเสนอ', 'A man in a shirt presenting next to a stand with a simple bar chart (bars only, no labels).'),
    ('team-meeting', 'ประชุมทีม', 'Exactly three office workers around a small round table discussing papers.'),
    ('handshake', 'จับมือ', 'Exactly two business people shaking hands, full body.'),
    ('success', 'ดีใจสำเร็จ', 'An office worker jumping with both arms raised in celebration.'),
    ('phone-call', 'คุยโทรศัพท์', 'A woman smiling while talking on a smartphone.'),
    ('megaphone', 'ประกาศด้วยโทรโข่ง', 'A person shouting into a megaphone, energetic pose.'),
    ('busy', 'งานยุ่ง', 'A tired office worker behind a tall pile of papers on a desk.'),
    ('tablet', 'ใช้แท็บเล็ต', 'A man standing and using a tablet with a blank screen.'),
    ('delivery', 'พนักงานส่งของ', 'A delivery rider in a cap holding a cardboard parcel (no logos).'),
])
batch('ของใช้ธุรกิจ ชุด 1', 'S1', 'business', 'ธุรกิจ', [
    ('bar-chart', 'กราฟแท่ง', 'A simple bar chart with four rising bars on two axes (no labels).'),
    ('pie-chart', 'กราฟวงกลม', 'A pie chart with four coloured slices, one slice pulled out.'),
    ('growth-arrow', 'ลูกศรเติบโต', 'A zig-zag upward arrow over small bars.'),
    ('calendar', 'ปฏิทิน', 'A desk calendar page with an empty grid and two rings on top (no numbers).'),
    ('checklist', 'รายการตรวจสอบ', 'A clipboard with three tick boxes all checked and short grey lines instead of text.'),
    ('search-doc', 'ค้นหาเอกสาร', 'A magnifying glass over a paper document with grey lines instead of text.'),
    ('laptop', 'แล็ปท็อป', 'An open laptop with a blank screen.'),
    ('phone', 'สมาร์ตโฟน', 'A smartphone with a blank screen.'),
    ('coffee', 'แก้วกาแฟ', 'A coffee cup with steam swirls.'),
    ('briefcase', 'กระเป๋าเอกสาร', 'A brown briefcase.'),
])
batch('ของใช้ธุรกิจ ชุด 2', 'S1', 'business', 'ธุรกิจ', [
    ('money-bag', 'ถุงเงิน', 'A money sack next to a small stack of plain gold coins (no symbols).'),
    ('piggy-bank', 'กระปุกออมสิน', 'A pink piggy bank with a coin going into the slot.'),
    ('credit-card', 'บัตร', 'A blank credit card with a chip (no numbers or logo).'),
    ('target', 'เป้าหมาย', 'A target board with an arrow in the bullseye.'),
    ('puzzle', 'จิ๊กซอว์', 'Two puzzle pieces fitting together.'),
    ('gears-bulb', 'ไอเดียกับเฟือง', 'A light bulb with two small gears inside.'),
    ('cart', 'รถเข็นช้อปปิ้ง', 'A shopping cart with two paper bags.'),
    ('shield', 'โล่ความปลอดภัย', 'A shield with a check mark.'),
    ('handshake-icon', 'สัญลักษณ์จับมือ', 'Two hands shaking, close-up.'),
    ('trophy-star', 'ถ้วยกับดาว', 'A trophy with a star on top.'),
])
batch('เทคโนโลยีและการสื่อสาร', 'S1', 'tech', 'เทคโนโลยี', [
    ('email', 'อีเมล', 'A closed envelope with a small heart seal.'),
    ('chat', 'แชต', 'Two overlapping empty chat bubbles.'),
    ('video-call', 'ประชุมออนไลน์', 'A laptop showing a video call grid of four simple faces.'),
    ('cloud-upload', 'อัปโหลดคลาวด์', 'A cloud with an upward arrow.'),
    ('wifi', 'ไวไฟ', 'A Wi-Fi router with signal arcs above it.'),
    ('headset', 'หูฟัง', 'A headset with a microphone.'),
    ('camera', 'กล้องถ่ายรูป', 'A compact camera.'),
    ('printer', 'เครื่องพิมพ์', 'A printer printing a blank page.'),
    ('folder', 'แฟ้มเอกสาร', 'A file folder with papers sticking out.'),
    ('bell', 'กระดิ่งแจ้งเตือน', 'A notification bell with motion lines.'),
])
batch('สงกรานต์', 'S2', 'songkran', 'สงกรานต์', [
    ('water-gun-kid', 'เด็กเล่นปืนฉีดน้ำ', 'A happy child in a colourful floral shirt playing with a water gun, water splashing.'),
    ('silver-bowl', 'ขันน้ำ', 'A traditional Thai silver water bowl with jasmine flowers floating in water.'),
    ('blessing-elder', 'รดน้ำดำหัว', 'Exactly two people: a young person gently pouring water from a small bowl over the hands of a smiling elderly person.'),
    ('sand-pagoda', 'เจดีย์ทราย', 'A small sand pagoda decorated with little colourful paper flags (flags blank).'),
    ('floral-shirt', 'เสื้อลายดอก', 'A person wearing a bright floral Hawaiian-style shirt and sunglasses, waving.'),
    ('water-splash', 'สายน้ำกระเซ็น', 'A big decorative water splash shape with droplets.'),
    ('garland', 'พวงมาลัย', 'A Thai jasmine flower garland (phuang malai) with a small red rose and ribbon tassels.'),
    ('songkran-street', 'ฉากถนนสงกรานต์', 'A joyful street water festival with people splashing water, colourful buildings.', '3:2', 'scene', 'Leave the upper third of the sky empty and calm for a title.'),
])
batch('ลอยกระทง', 'S2', 'loykrathong', 'ลอยกระทง', [
    ('krathong', 'กระทงใบตอง', 'A traditional krathong made of banana leaves and flowers with one lit candle and three incense sticks.'),
    ('sky-lanterns', 'โคมลอย', 'Three glowing paper sky lanterns floating upward.'),
    ('woman-thai-dress', 'หญิงชุดไทยถือกระทง', 'A woman in a traditional Thai dress (sabai shawl and long wrap skirt) holding a krathong.'),
    ('lotus-krathong', 'กระทงดอกบัว', 'A floating krathong shaped like a pink lotus with a candle.'),
    ('candle', 'เทียน', 'One lit candle with a soft glow.'),
    ('river-fireworks', 'พลุเหนือแม่น้ำ', 'Fireworks bursting in the night sky over a river.', '3:2', 'scene', 'Leave the upper third of the sky dark and empty for a title.'),
    ('moon-river', 'จันทร์เต็มดวงเหนือแม่น้ำ', 'A full moon above a calm river at night with floating krathongs and their reflections.', '3:2', 'scene', 'Leave the upper-left area empty for a title.'),
    ('loykrathong-poster', 'ฉากลอยกระทงแนวตั้ง', 'Night river with many floating krathongs, small lanterns in the sky, a full moon.', '2:3', 'scene', 'Leave the upper third empty and calm for a title.'),
])
batch('วันสำคัญของไทย', 'S2', 'occasions', 'วันสำคัญ', [
    ('teachers-day-tray', 'พานไหว้ครู', 'A Thai teacher-honouring offering tray (phan) decorated with marigolds, jasmine and a cone-shaped floral arrangement.'),
    ('mothers-day-jasmine', 'มะลิวันแม่', 'A bunch of white jasmine flowers with green leaves tied with a light-blue ribbon.'),
    ('fathers-day-canna', 'ดอกพุทธรักษาวันพ่อ', 'Yellow canna lily flowers with long green leaves.'),
    ('childrens-day', 'วันเด็ก', 'Exactly two happy children holding colourful balloons.'),
    ('new-year', 'ปีใหม่', 'A festive party popper with confetti and a party hat.'),
    ('chinese-new-year', 'ตรุษจีน', 'A red Chinese lantern with tassels and two mandarin oranges with leaves (no characters).'),
    ('red-envelope', 'อั่งเปา', 'A plain red envelope with a simple gold flower pattern (no characters).'),
    ('thai-flag', 'ธงชาติไทย', ('A Thai national flag waving on a pole. The flag has exactly five horizontal stripes from top to bottom: red, white, '
                                'blue (double height), white, red.')),
    ('candle-procession', 'เวียนเทียน', 'Hands holding a lit candle, a lotus bud and three incense sticks together.'),
    ('graduation-cap', 'หมวกรับปริญญา', 'A graduation cap with a tassel on top of a rolled diploma.'),
])
batch('อาหารไทย', 'S2', 'thai-food', 'อาหารไทย', [
    ('somtam', 'ส้มตำ', 'Thai green papaya salad on a plate with a clay mortar and wooden pestle beside it.'),
    ('mango-sticky-rice', 'ข้าวเหนียวมะม่วง', 'Mango sticky rice on a plate: sliced yellow mango, white sticky rice, coconut cream.'),
    ('padthai', 'ผัดไทย', 'A plate of pad thai noodles with shrimp, lime wedge and bean sprouts.'),
    ('tomyum', 'ต้มยำกุ้ง', 'A bowl of tom yum soup with shrimp, chilli and herbs.'),
    ('thai-tea', 'ชาไทย', 'Orange Thai iced tea in a clear plastic cup with a straw.'),
    ('boat-noodles', 'ก๋วยเตี๋ยวเรือ', 'A small bowl of dark-broth boat noodles with herbs.'),
    ('grilled-chicken', 'ไก่ย่างข้าวเหนียว', 'Grilled chicken pieces next to a small bamboo sticky-rice basket.'),
    ('coconut-drink', 'น้ำมะพร้าว', 'A fresh green coconut with a straw.'),
    ('roti', 'โรตี', 'A plate of roti pancake pieces drizzled with sweetened condensed milk.'),
    ('khanom-krok', 'ขนมครก', 'A tray of Thai coconut pancakes (khanom krok) in a round pan.'),
])
batch('ตลาดและวิถีไทย', 'S2', 'thai-market', 'ตลาดไทย', [
    ('food-cart', 'รถเข็นขายอาหาร', 'A Thai street food cart with a small umbrella and pots (no signs).'),
    ('fruit-stall', 'แผงผลไม้', 'A fruit stall with baskets of mangoes, bananas, durian and mangosteens.'),
    ('floating-boat', 'เรือตลาดน้ำ', 'A wooden boat at a floating market loaded with fruits, a vendor in a wide straw hat paddling.'),
    ('tuktuk', 'รถตุ๊กตุ๊ก', 'A colourful Thai tuk-tuk three-wheeler seen from the side (no writing).'),
    ('motorbike-taxi', 'วินมอเตอร์ไซค์', 'A motorcycle taxi rider in a plain orange vest on a scooter.'),
    ('shoulder-pole-vendor', 'แม่ค้าหาบเร่', 'A street vendor carrying two baskets on a bamboo shoulder pole.'),
    ('market-umbrella', 'ร่มแผงตลาด', 'A big striped market umbrella over a small table of vegetables.'),
    ('market-poster', 'ฉากตลาดชุมชนแนวตั้ง', 'A lively outdoor community market with vendors, umbrellas, shoppers, green mountains in the background.', '2:3', 'scene', 'Leave the upper third (sky) empty and calm for a big title.'),
])
batch('สถานที่และธรรมชาติไทย', 'S2', 'thai-places', 'สถานที่ไทย', [
    ('temple', 'วัดไทย', 'A generic Thai Buddhist temple hall with layered orange and green roofs (not a real specific temple).'),
    ('elephant', 'ช้างไทย', 'A friendly Thai elephant standing.'),
    ('longtail-boat', 'เรือหางยาว', 'A wooden longtail boat with colourful ribbons on the bow, on calm water.'),
    ('rice-terraces', 'นาขั้นบันได', 'Green rice terraces on a hillside with a small hut.'),
    ('thai-house', 'เรือนไทย', 'A traditional Thai wooden house on stilts with steep roofs.'),
    ('lotus-pond', 'สระบัว', 'A pond with pink lotus flowers and round leaves.'),
    ('north-hills', 'ฉากดอยทางเหนือ', 'Misty green hills of northern Thailand at sunrise with pine trees.', '3:2', 'scene', 'Leave the upper third of the sky empty for a title.'),
    ('island', 'ฉากเกาะทะเลใต้', 'A tropical island with limestone cliffs, turquoise sea and a longtail boat.', '3:2', 'scene', 'Leave the upper third of the sky empty for a title.'),
])
batch('ต้นไม้ในกระถาง', 'S1', 'plants', 'ต้นไม้', [
    ('monstera', 'มอนสเตอร่า', 'A monstera plant in a pot.'), ('cactus', 'กระบองเพชร', 'A cactus in a small pot.'),
    ('succulent', 'ไม้อวบน้ำ', 'A rosette succulent in a small pot.'), ('snake-plant', 'ลิ้นมังกร', 'A snake plant in a pot.'),
    ('hanging-plant', 'ไม้แขวน', 'A hanging pot with trailing vines.'), ('small-tree', 'ต้นไม้เล็ก', 'A small round tree.'),
    ('bonsai', 'บอนไซ', 'A bonsai tree in a shallow pot.'), ('sunflower-pot', 'ทานตะวันในกระถาง', 'A sunflower in a pot.'),
    ('herb-pot', 'สมุนไพรในกระถาง', 'A pot of basil herbs.'), ('fern', 'เฟิร์น', 'A fern in a pot.'),
])
batch('ดอกไม้และใบไม้', 'S2', 'flowers', 'ดอกไม้', [
    ('bouquet', 'ช่อดอกไม้', 'A bouquet of mixed flowers wrapped in kraft paper.'), ('rose', 'กุหลาบ', 'One red rose with a stem and leaves.'),
    ('tulip', 'ทิวลิป', 'One pink tulip with a stem.'), ('lotus-flower', 'ดอกบัว', 'One pink lotus flower.'),
    ('orchid', 'กล้วยไม้', 'A purple orchid branch.'), ('jasmine', 'มะลิ', 'A sprig of white jasmine flowers.'),
    ('frangipani', 'ลีลาวดี', 'Three white-and-yellow frangipani flowers with a leaf.'), ('leaf-branch', 'กิ่งใบไม้', 'A branch with green leaves.'),
    ('eucalyptus', 'ยูคาลิปตัส', 'A eucalyptus sprig.'), ('wildflowers', 'ดอกไม้ป่า', 'A small bunch of wildflowers.'),
])
batch('ท้องฟ้าและอากาศ', 'S1', 'weather', 'ท้องฟ้าและอากาศ', [
    ('cloud', 'ก้อนเมฆ', 'A fluffy cloud.'), ('rain-cloud', 'เมฆฝน', 'A cloud with raindrops.'), ('rainbow', 'รุ้ง', 'A rainbow arc with two small clouds.'),
    ('moon-stars', 'พระจันทร์กับดาว', 'A crescent moon with three small stars.'), ('lightning', 'ฟ้าผ่า', 'A cloud with a lightning bolt.'),
    ('wind', 'ลม', 'Curly wind swirl lines with two leaves.'), ('thermometer', 'เทอร์โมมิเตอร์', 'A thermometer.'),
    ('umbrella', 'ร่ม', 'An open umbrella.'), ('sun-cloud', 'แดดกับเมฆ', 'A sun peeking behind a cloud.'), ('snowflake', 'เกล็ดหิมะ', 'A snowflake.'),
])
batch('กรอบและของตกแต่ง', 'S1', 'decor', 'ของตกแต่ง', [
    ('frame-rect', 'กรอบสี่เหลี่ยม', 'An empty hand-drawn rounded rectangle frame with a doodle outline.', '3:2'),
    ('wreath', 'พวงหรีดใบไม้', 'An empty circular wreath made of small leaves.'),
    ('washi-tape', 'เทปกาวลายน่ารัก', 'One strip of patterned washi tape, slightly diagonal.'),
    ('sticky-note', 'กระดาษโน้ต', 'One blank yellow sticky note with a slightly curled corner.'),
    ('torn-paper', 'กระดาษฉีก', 'One blank piece of torn paper.'),
    ('ribbon-banner', 'ริบบิ้นแบนเนอร์', 'A blank ribbon banner with folded ends.', '3:2'),
    ('curved-arrow', 'ลูกศรวาดมือ', 'One curvy hand-drawn arrow.'),
    ('sparkles', 'ประกาย', 'A cluster of three sparkle stars.'),
    ('hearts', 'หัวใจ', 'A cluster of three small hearts.'),
    ('doodle-corner', 'มุมตกแต่ง', 'A corner decoration of small doodles (stars, dots, squiggles) arranged in an L shape.'),
])
batch('ลายไทยและของตกแต่งแบบไทย', 'S2', 'thai-ornament', 'ลายไทย', [
    ('kanok-corner', 'ลายกนกมุม', 'A gold Thai kanok flame-pattern ornament for a corner, L-shaped.'),
    ('thai-border', 'แถบลายไทย', 'A horizontal gold Thai pattern border strip.', '3:2'),
    ('lotus-ornament', 'ลายดอกบัว', 'A symmetrical gold Thai lotus ornament.'),
    ('medallion', 'ลายไทยวงกลม', 'A circular gold Thai pattern medallion.'),
    ('garland-border', 'แถบมาลัย', 'A horizontal border of hanging Thai jasmine garlands.', '3:2'),
    ('thai-cloud', 'ลายเมฆไทย', 'A Thai-style curling cloud motif.'),
    ('thai-frame', 'กรอบลายไทย', 'An empty rectangular gold frame with Thai pattern corners.', '3:2'),
    ('elephant-ornament', 'ช้างลายไทย', 'A decorative elephant with Thai pattern details in gold and red.'),
])
batch('สุขภาพ', 'S1', 'health', 'สุขภาพ', [
    ('doctor', 'หมอ', 'A friendly doctor in a white coat with a stethoscope.'), ('nurse', 'พยาบาล', 'A friendly nurse in a white uniform holding a clipboard.'),
    ('stethoscope', 'หูฟังแพทย์', 'A stethoscope.'), ('pills', 'ยา', 'A pill bottle and two capsules.'),
    ('hand-washing', 'ล้างมือ', 'Two hands washing with soap bubbles.'), ('mask', 'หน้ากากอนามัย', 'A surgical face mask.'),
    ('healthy-plate', 'อาหารสุขภาพ', 'A plate with vegetables, rice and fish.'), ('heartbeat', 'หัวใจเต้น', 'A heart with a heartbeat line.'),
])
batch('กีฬา', 'S1', 'sport', 'กีฬา', [
    ('football-kid', 'เด็กเตะฟุตบอล', 'A child kicking a football.'), ('badminton', 'แบดมินตัน', 'A badminton racket and shuttlecock.'),
    ('takraw', 'ตะกร้อ', 'A rattan sepak takraw ball.'), ('swimming', 'ว่ายน้ำ', 'A child swimming with goggles.'),
    ('cycling', 'ปั่นจักรยาน', 'A person riding a bicycle.'), ('yoga', 'โยคะ', 'A person doing a yoga pose on a mat.'),
    ('podium', 'แท่นรับรางวัล', 'A three-step winners podium (no numbers).'), ('stopwatch', 'นาฬิกาจับเวลา', 'A whistle and a stopwatch.'),
])
batch('ท่องเที่ยว', 'S1', 'travel', 'ท่องเที่ยว', [
    ('suitcase', 'กระเป๋าเดินทาง', 'A suitcase with travel stickers (stickers blank).'), ('passport', 'พาสปอร์ต', 'A closed blank passport with a boarding pass.'),
    ('airplane', 'เครื่องบิน', 'A small airplane flying.'), ('map-pin', 'แผนที่', 'A folded map with a location pin.'),
    ('beach-umbrella', 'ร่มชายหาด', 'A beach umbrella with a towel and sandals.'), ('tent', 'เต็นท์', 'A camping tent with a small campfire.'),
    ('compass', 'เข็มทิศ', 'A compass (no letters).'), ('photo-camera', 'กล้องท่องเที่ยว', 'A camera with a strap.'),
])
batch('สติกเกอร์ 3 มิติ: พื้นฐาน', 'S3', '3d-basic', 'สติกเกอร์ 3 มิติ', [
    ('heart', 'หัวใจ', 'A chunky heart.'), ('thumbs-up', 'ยกนิ้ว', 'A hand giving a thumbs up.'), ('check', 'เครื่องหมายถูก', 'A round badge with a check mark.'),
    ('cross', 'เครื่องหมายผิด', 'A round badge with an X mark.'), ('bolt', 'สายฟ้า', 'A lightning bolt.'), ('fire', 'ไฟ', 'A flame.'),
    ('crown', 'มงกุฎ', 'A crown.'), ('diamond', 'เพชร', 'A diamond gem.'), ('rocket', 'จรวด', 'A rocket.'), ('balloon', 'ลูกโป่ง', 'Two balloons tied together.'),
])
batch('สติกเกอร์ 3 มิติ: เรียนและงาน', 'S3', '3d-work', 'สติกเกอร์ 3 มิติ', [
    ('pencil', 'ดินสอ', 'A pencil.'), ('books', 'กองหนังสือ', 'A stack of three books (no titles).'), ('grad-cap', 'หมวกรับปริญญา', 'A graduation cap.'),
    ('laptop', 'แล็ปท็อป', 'A laptop with a blank screen.'), ('chart', 'กราฟแท่ง', 'Three rising bars.'), ('alarm', 'นาฬิกาปลุก', 'An alarm clock (no numbers).'),
    ('calculator', 'เครื่องคิดเลข', 'A calculator (blank buttons).'), ('megaphone', 'โทรโข่ง', 'A megaphone.'), ('bulb', 'หลอดไฟ', 'A light bulb.'), ('target', 'เป้า', 'A target with an arrow.'),
])
batch('สติกเกอร์ 3 มิติ: ตัวเลข 0–9', 'S3', '3d-numbers', 'ตัวเลข 3 มิติ', [
    (f'number-{n}', f'เลข {n} สามมิติ', (f'Exactly one single digit "{n}" as a chunky 3D balloon-like numeral. This is the ONLY character allowed in the image; '
                                    'no other text.')) for n in range(10)
])
batch('สติกเกอร์ 3 มิติ: ป้ายและของขวัญ', 'S3', '3d-badges', 'สติกเกอร์ 3 มิติ', [
    ('speech', 'กล่องคำพูด', 'An empty speech bubble.'), ('price-tag', 'ป้ายราคา', 'A blank price tag with a string.'), ('gift', 'ของขวัญ', 'A gift box.'),
    ('bag', 'ถุงช้อปปิ้ง', 'A shopping bag (no logo).'), ('coin', 'เหรียญ', 'A plain gold coin.'), ('burst', 'ป้ายดาวระเบิด', 'A blank starburst badge.'),
    ('ribbon-badge', 'ป้ายริบบิ้น', 'A blank round badge with two ribbon tails.'), ('arrow', 'ลูกศร', 'A curved arrow.'), ('pin', 'หมุดตำแหน่ง', 'A location pin.'), ('cart', 'รถเข็น', 'A shopping cart.'),
])
batch('ฉากพื้นหลังสไลด์ 3:2', 'S1', 'slide-bg', 'ฉากสไลด์', [
    (s, t, d, '3:2', 'scene', sp) for s, t, d, sp in [
        ('classroom', 'ห้องเรียน', 'A classroom wall with a large blank chalkboard, a clock without numbers and plants.', 'Keep the chalkboard area completely empty for text.'),
        ('desk-top', 'โต๊ะทำงานมุมบน', 'A top-down view of a desk with stationery, a plant and a cup arranged around the edges.', 'Leave a large empty area in the centre for text.'),
        ('doodle-frame', 'ขอบลายเส้น', 'Cute doodles (stars, books, pencils, clouds) arranged only around the edges on a cream background.', 'Leave the centre 60% completely empty for text.'),
        ('hills', 'ทุ่งหญ้าและภูเขา', 'Rolling green hills with small trees and a few clouds.', 'Leave the upper half of the sky empty for text.'),
        ('meeting-room', 'ห้องประชุม', 'An office meeting room with a big blank screen on the wall.', 'Keep the screen area empty for text.'),
        ('science-lab', 'ห้องวิทยาศาสตร์', 'A science lab with shelves of flasks and a blank board.', 'Keep the board empty for text.'),
        ('library', 'ห้องสมุด', 'Bookshelves on the left and right edges with a soft wall in between.', 'Leave the centre empty for text.'),
        ('playground', 'สนามเด็กเล่น', 'A school playground with a slide and swings along the bottom.', 'Leave the upper half of the sky empty for text.'),
    ]
])
batch('ฉากโปสเตอร์แนวตั้ง 2:3', 'S2', 'poster-bg', 'ฉากโปสเตอร์', [
    (s, t, d, '2:3', 'scene', sp) for s, t, d, sp in [
        ('festival-market', 'ตลาดนัดเทศกาล', 'An evening community festival market with string lights and food stalls along the bottom.', 'Leave the upper third empty for a big title.'),
        ('mountain-lake', 'ทะเลสาบภูเขา', 'A mountain lake landscape with pine trees.', 'Leave the upper third empty for a big title.'),
        ('beach', 'ชายหาด', 'A tropical beach with palm trees and gentle waves.', 'Leave the upper third empty for a big title.'),
        ('songkran', 'สงกรานต์', 'People splashing water at a festive Songkran street along the bottom half.', 'Leave the upper third empty for a big title.'),
        ('garden-frame', 'กรอบสวนดอกไม้', 'Lush flowers and leaves framing all four edges.', 'Leave the centre empty for text.'),
        ('temple-sunset', 'วัดยามเย็น', 'Silhouettes of generic Thai temple roofs at sunset.', 'Leave the upper half of the sky empty for a title.'),
        ('rice-field', 'ทุ่งนา', 'Golden rice fields with a small hut and a farmer in a straw hat.', 'Leave the upper half of the sky empty for a title.'),
        ('city-night', 'เมืองยามค่ำ', 'A city skyline at night with soft lights along the bottom.', 'Leave the upper half empty for a title.'),
    ]
])
batch('ฉากโพสต์โซเชียล 1:1', 'S3', 'social-bg', 'ฉากโพสต์', [
    (s, t, d, '1:1', 'scene', sp) for s, t, d, sp in [
        ('podium', 'แท่นโชว์สินค้า', 'Two round pastel podiums for product display with soft spheres around.', 'Keep the area above the podiums empty.'),
        ('blobs', 'ฟองสีพาสเทล', 'Soft pastel abstract blob shapes around the edges.', 'Leave the centre empty for text.'),
        ('neon-sale', 'พื้นหลังลดราคานีออน', 'A dark violet backdrop with glowing neon light beams and floating 3D cubes.', 'Leave the centre empty for text.'),
        ('confetti', 'คอนเฟตติฉลอง', 'Floating 3D confetti, balloons and gift boxes around the edges.', 'Leave the centre empty for text.'),
        ('leaves', 'ใบไม้รอบขอบ', 'Glossy 3D tropical leaves along the corners.', 'Leave the centre empty for text.'),
        ('waves', 'คลื่นไล่สี', 'Smooth glossy 3D waves in violet and pink at the bottom.', 'Leave the upper two thirds empty for text.'),
        ('food-flatlay', 'อาหารมุมบน', 'Top-down 3D dishes and fruits arranged around the edges of a table.', 'Leave the centre empty for text.'),
        ('desk-flatlay', 'โต๊ะทำงานมุมบน 3 มิติ', 'Top-down 3D desk objects (laptop, plant, cup, notebook) around the edges.', 'Leave the centre empty for text.'),
    ]
])
batch('กรอบเกียรติบัตร 3:2', 'S2', 'certificate', 'กรอบเกียรติบัตร', [
    (s, t, d, '3:2', 'scene', 'The whole centre must stay completely empty for certificate text.') for s, t, d in [
        ('thai-gold', 'ลายไทยทอง', 'An elegant certificate border with gold Thai pattern corners on a cream background.'),
        ('kids-stars', 'เด็กและดาว', 'A cheerful kids certificate border with stars, crayons and balloons along the edges.'),
        ('floral', 'ดอกไม้', 'A soft floral certificate border with watercolour-like flowers in the corners.'),
        ('medal-ribbon', 'เหรียญและริบบิ้น', 'A certificate border with a gold medal and ribbons in the bottom-right corner and a thin double line border.'),
        ('elegant-lines', 'เส้นคู่หรูหรา', 'A simple elegant double-line border with small flourishes at the corners, navy and gold.'),
        ('academic', 'วิชาการ', 'A blue and gold academic certificate border with laurel leaves at the bottom corners.'),
    ]
])

# ================================================================ SET 2 · corporate / bank graphics (S4 illustration, S5 icon)
STAFF = 'neat business clothes: navy blazer or white shirt, dark trousers or knee-length skirt, no logo, no name tag text'
NOSYM = 'No currency symbols, no numbers, no letters anywhere.'

batch('ภาพตั้งต้นสไตล์องค์กร (ทำก่อนชุด 34–52)', 'MIX', 'anchor', 'ภาพตั้งต้น', [
    ('S4|anchor-woman-presenting', 'พนักงานหญิงพรีเซนต์', f'A confident Thai businesswoman standing and presenting with one open hand, full body. {STAFF}.'),
    ('S4|anchor-tree', 'ต้นไม้', 'One round green tree with a simple trunk.'),
    ('S5|anchor-piggy-bank', 'ไอคอนกระปุกออมสิน', f'A piggy bank with a coin going into the slot. {NOSYM}'),
    ('S5|anchor-bank-building', 'ไอคอนอาคารธนาคาร', f'A classic bank building with a triangular roof and four columns. {NOSYM}'),
])
batch('พนักงานออฟฟิศ ท่าทางต่าง ๆ', 'S4', 'office-people', 'พนักงานออฟฟิศ', [
    ('woman-pointing', 'พนักงานหญิงชี้ไปด้านข้าง', f'A Thai businesswoman pointing to the side with one hand, smiling, full body. {STAFF}.'),
    ('man-thumbs-up', 'พนักงานชายชูนิ้วโป้ง', f'A Thai businessman giving a thumbs up, full body. {STAFF}.'),
    ('woman-tablet', 'พนักงานหญิงถือแท็บเล็ต', f'A Thai businesswoman holding a tablet with a blank screen, full body. {STAFF}.'),
    ('man-laptop-sitting', 'พนักงานชายนั่งใช้แล็ปท็อป', f'A Thai businessman sitting on an office chair working on a laptop with a blank screen. {STAFF}.'),
    ('woman-phone-call', 'พนักงานหญิงคุยโทรศัพท์', f'A Thai businesswoman talking on a smartphone, standing, full body. {STAFF}.'),
    ('man-idea', 'พนักงานชายชี้ขึ้นมีไอเดีย', f'A Thai businessman pointing one finger up with a small glowing light bulb above his head, full body. {STAFF}.'),
    ('woman-blank-sign', 'พนักงานหญิงถือป้ายว่าง', f'A Thai businesswoman holding a large blank white sign board in front of her chest, full body. {STAFF}.'),
    ('man-briefcase-walking', 'พนักงานชายเดินถือกระเป๋า', f'A Thai businessman walking with a briefcase, side view, full body. {STAFF}.'),
    ('woman-waving', 'พนักงานหญิงโบกมือทักทาย', f'A Thai businesswoman waving hello with a friendly smile, full body. {STAFF}.'),
    ('man-arms-crossed', 'พนักงานชายกอดอกมั่นใจ', f'A confident Thai businessman standing with arms crossed, full body. {STAFF}.'),
])
batch('บริการในธนาคาร', 'S4', 'bank-service', 'บริการธนาคาร', [
    ('teller-counter', 'พนักงานหน้าเคาน์เตอร์', f'A smiling female bank teller behind a plain service counter, upper body visible. {STAFF}.'),
    ('advisor-customer', 'ที่ปรึกษากับลูกค้า', f'Exactly two people sitting at a desk: a bank advisor showing a blank document to a customer. Advisor wears {STAFF}.'),
    ('customer-atm', 'ลูกค้าใช้ตู้ ATM', 'A customer using a plain ATM machine with a blank screen, three-quarter back view, full body.'),
    ('security-guard', 'พนักงานรักษาความปลอดภัย', 'A friendly security guard in a plain uniform without badges or text, standing, full body.'),
    ('queue-ticket', 'ลูกค้าถือบัตรคิว', 'A customer holding a small blank queue ticket and waiting, standing, full body.'),
    ('handing-card', 'พนักงานยื่นบัตรให้ลูกค้า', f'Exactly two people: a bank staff member handing a blank card to a customer. Staff wears {STAFF}.'),
    ('mobile-app', 'ลูกค้าใช้แอปบนมือถือ', 'A young adult customer smiling at a smartphone with a blank screen, standing, full body.'),
    ('call-center', 'พนักงานคอลเซ็นเตอร์', f'A call-centre agent with a headset sitting at a desk with a computer showing a blank screen. {STAFF}.'),
    ('handshake-deal', 'ผู้จัดการจับมือลูกค้า', f'Exactly two people shaking hands: a bank manager and a customer, full body. Manager wears {STAFF}.'),
    ('helping-elderly', 'พนักงานช่วยผู้สูงอายุ', f'Exactly two people: a bank staff member kindly helping an elderly customer with a blank form. Staff wears {STAFF}.'),
])
batch('ลูกค้าและชีวิตประจำวัน', 'S4', 'customers', 'ลูกค้า', [
    ('family-four', 'ครอบครัวสี่คน', 'Exactly four people: a Thai family of father, mother and two children standing together, full body.'),
    ('couple-house-key', 'คู่รักถือกุญแจบ้าน', 'Exactly two people: a young couple happily holding up a house key.'),
    ('elderly-couple', 'คู่ผู้สูงอายุ', 'Exactly two people: a smiling elderly Thai couple walking arm in arm, full body.'),
    ('student-savings', 'นักศึกษาหยอดกระปุก', 'A university student putting a coin into a piggy bank.'),
    ('shop-owner', 'เจ้าของร้านค้า', 'A small shop owner in an apron standing proudly with arms open, full body.'),
    ('farmer-phone', 'เกษตรกรใช้มือถือ', 'A Thai farmer in a straw hat smiling at a smartphone with a blank screen, full body.'),
    ('delivery-rider', 'ไรเดอร์ส่งของ', 'A delivery rider on a small motorbike with a plain delivery box (no logo), side view.'),
    ('woman-shopping', 'ผู้หญิงถือถุงช้อปปิ้ง', 'A woman walking with two plain shopping bags, full body.'),
    ('man-reading-phone', 'ผู้ชายดูมือถือ', 'A man in casual clothes sitting on a bench reading his smartphone.'),
    ('freelancer-cafe', 'ฟรีแลนซ์ทำงานในคาเฟ่', 'A young freelancer working on a laptop with a blank screen at a small cafe table with a cup.'),
])
batch('ทีมงานและการประชุม', 'S4', 'teamwork', 'ทีมงาน', [
    ('meeting-table', 'ประชุมรอบโต๊ะ', f'Exactly four colleagues in a meeting around a table with blank papers and laptops. {STAFF}.'),
    ('discuss-chart', 'สองคนคุยเรื่องกราฟ', f'Exactly two colleagues standing beside a board with a simple bar chart (no labels). {STAFF}.'),
    ('team-celebrate', 'ทีมฉลองความสำเร็จ', f'Exactly three colleagues celebrating with raised arms, full body. {STAFF}.'),
    ('presenter-audience', 'พรีเซนต์ต่อหน้าผู้ฟัง', f'One presenter beside a blank screen and exactly three seated listeners seen from behind. {STAFF}.'),
    ('video-call', 'ประชุมออนไลน์', 'A person at a desk on a video call; the laptop screen shows two simple faceless avatars.'),
    ('sticky-notes', 'ระดมความคิด', f'Exactly two colleagues placing blank coloured sticky notes on a wall. {STAFF}.'),
    ('handshake-close', 'จับมือระยะใกล้', 'A close-up of two hands shaking, with navy and grey suit sleeves.'),
    ('group-five', 'กลุ่มพนักงานห้าคน', f'Exactly five colleagues standing in a row smiling, full body. {STAFF}.'),
])
batch('คนกับแนวคิดธุรกิจ', 'S4', 'concepts', 'แนวคิดธุรกิจ', [
    ('stairs-goal', 'เดินขึ้นบันไดสู่เป้าหมาย', 'A businessperson climbing simple blocks shaped like stairs towards a small flag at the top.'),
    ('watering-money-plant', 'รดน้ำต้นไม้เงิน', f'A person watering a small plant whose leaves are gold coins. {NOSYM}'),
    ('magnifier-search', 'คนถือแว่นขยายใหญ่', 'A person holding a giant magnifying glass and looking through it.'),
    ('giant-coin', 'คนแบกเหรียญยักษ์', f'A person carrying a giant plain gold coin on one shoulder. {NOSYM}'),
    ('balance-scale', 'คนยืนบนตาชั่ง', 'A person standing calmly in the middle of a simple balance scale with two equal pans.'),
    ('coin-stack-sit', 'คนนั่งบนกองเหรียญ', f'A relaxed person sitting on top of a tall stack of plain gold coins using a laptop. {NOSYM}'),
    ('security-shield', 'คนถือโล่ป้องกัน', 'A person holding a large blue shield with a white check mark.'),
    ('target-arrow', 'คนกับเป้าหมายและลูกศร', 'A person standing next to a large round target with one arrow in the centre.'),
    ('lightbulb-lift', 'คนยกหลอดไฟไอเดีย', 'A person lifting a large glowing light bulb above the head with both hands.'),
    ('gears-thinking', 'คนคิดกับเฟือง', 'A person in thinking pose with three interlocking gears floating beside the head.'),
])
batch('มือและท่าทาง', 'S4', 'hands', 'มือ', [
    ('phone-hand', 'มือถือสมาร์ตโฟน', 'One hand holding a smartphone with a blank screen.'),
    ('card-tap', 'มือแตะบัตรจ่ายเงิน', 'One hand tapping a blank card on a small payment terminal with a blank screen.'),
    ('thumbs-up', 'มือชูนิ้วโป้ง', 'One hand giving a thumbs up, with a navy shirt cuff.'),
    ('pointing', 'มือชี้', 'One hand pointing with the index finger to the right.'),
    ('coin-hand', 'มือถือเหรียญ', f'One open hand holding a single plain gold coin. {NOSYM}'),
    ('heart-hands', 'สองมือประคองหัวใจ', 'Two cupped hands holding a small blue heart.'),
    ('signing', 'มือเซ็นเอกสาร', 'One hand signing a blank document with a pen (only a simple wavy line as the signature).'),
    ('ok-hand', 'มือทำสัญลักษณ์โอเค', 'One hand making an OK gesture.'),
])
batch('ท้องฟ้าและดวงดาว', 'S4', 'sky', 'ท้องฟ้า', [
    ('sun', 'ดวงอาทิตย์', 'A round warm-gold sun with simple rays.'),
    ('crescent-moon', 'พระจันทร์เสี้ยว', 'A crescent moon in soft gold.'),
    ('star', 'ดาวดวงเดียว', 'One five-pointed gold star.'),
    ('star-cluster', 'กลุ่มดาว', 'A small cluster of three gold stars of different sizes and two tiny sparkles.'),
    ('cloud', 'ก้อนเมฆ', 'One fluffy white and light-grey cloud.'),
    ('cloud-group', 'กลุ่มเมฆ', 'Three overlapping clouds in white and light blue.'),
    ('rainbow', 'รุ้งกินน้ำ', 'A soft rainbow arc in the palette colours ending in two small clouds.'),
    ('shooting-star', 'ดาวตก', 'A gold shooting star with a curved trail.'),
    ('planet', 'ดาวเคราะห์มีวงแหวน', 'A ringed planet in blue and teal.'),
    ('sun-cloud', 'ดวงอาทิตย์กับเมฆ', 'A sun partly behind one cloud.'),
])
batch('ฉากธรรมชาติ 3:2', 'S4', 'landscape', 'ฉากธรรมชาติ', [
    (s, t, d, '3:2', 'scene', sp) for s, t, d, sp in [
        ('mountain-sunrise', 'ภูเขายามเช้า', 'Layered blue mountains with a sunrise.', 'Leave the upper half of the sky empty for text.'),
        ('ocean', 'ทะเลและขอบฟ้า', 'A calm ocean horizon with gentle waves.', 'Leave the upper half of the sky empty for text.'),
        ('city-day', 'เมืองกลางวัน', 'A modern city skyline along the bottom with a clear blue sky.', 'Leave the upper half empty for text.'),
        ('city-night', 'เมืองยามค่ำ', 'A city skyline at night with lit windows along the bottom and a navy sky.', 'Leave the upper half empty for text.'),
        ('forest', 'ป่าไม้', 'Rows of simple green trees along the bottom.', 'Leave the upper half empty for text.'),
        ('rice-field', 'ทุ่งนา', 'Green rice fields in layers with distant hills.', 'Leave the upper half empty for text.'),
        ('river-bridge', 'แม่น้ำและสะพาน', 'A river with a modern bridge and distant buildings along the bottom.', 'Leave the upper half empty for text.'),
        ('starry-night', 'ท้องฟ้ายามค่ำมีดาว', 'A navy night sky with many small gold stars and a crescent moon in one corner.', 'Leave the centre empty for text.'),
    ]
])
batch('ต้นไม้และพืช', 'S4', 'trees', 'ต้นไม้', [
    ('round-tree', 'ต้นไม้ทรงกลม', 'One tree with a round green crown.'), ('pine', 'ต้นสน', 'One pine tree.'),
    ('palm', 'ต้นมะพร้าว', 'One coconut palm tree.'), ('bush', 'พุ่มไม้', 'One rounded green bush.'),
    ('monstera-pot', 'กระถางมอนสเตอร่า', 'A monstera plant in a white office pot.'), ('flower-pot', 'กระถางดอกไม้', 'A pot with three simple flowers.'),
    ('leaf-branch', 'กิ่งใบไม้', 'One branch with several green leaves.'), ('bamboo', 'ต้นไผ่', 'A cluster of three bamboo stems with leaves.'),
    ('sprout', 'ต้นกล้า', 'A small sprout with two leaves growing from soil.'), ('tall-plant', 'ต้นไม้สูงในกระถาง', 'A tall leafy plant in a grey pot.'),
])
batch('สัตว์', 'S4', 'animals', 'สัตว์', [
    ('bird', 'นกบิน', 'One small bird flying.'), ('cat', 'แมว', 'One sitting cat.'), ('dog', 'สุนัข', 'One sitting dog.'),
    ('elephant', 'ช้างไทย', 'One Thai elephant, side view.'), ('fish', 'ปลา', 'One fish.'), ('butterfly', 'ผีเสื้อ', 'One butterfly.'),
    ('rabbit', 'กระต่าย', 'One sitting rabbit.'), ('turtle', 'เต่า', 'One turtle walking.'), ('owl', 'นกฮูก', 'One owl on a short branch.'),
    ('duck', 'เป็ด', 'One duck.'),
])
batch('อากาศและฤดูกาล', 'S4', 'weather', 'อากาศ', [
    ('rain-cloud', 'เมฆฝน', 'One cloud with falling rain drops.'), ('storm', 'เมฆฟ้าผ่า', 'One dark cloud with a lightning bolt.'),
    ('wind', 'ลมพัดใบไม้', 'Curved wind lines with two flying leaves.'), ('umbrella', 'ร่ม', 'One open umbrella.'),
    ('water-drop', 'หยดน้ำ', 'One water drop.'), ('wave', 'คลื่น', 'One curling ocean wave.'),
    ('autumn-leaves', 'ใบไม้ร่วง', 'Three falling leaves in gold and teal.'), ('thermometer', 'เทอร์โมมิเตอร์', 'One thermometer with no numbers.'),
])
batch('รูปทรงนามธรรม', 'S4', 'shapes', 'รูปทรง', [
    ('blob-navy', 'ก้อนรูปทรงอิสระน้ำเงิน', 'One smooth organic blob shape in navy.'), ('blob-teal', 'ก้อนรูปทรงอิสระเขียวน้ำทะเล', 'One smooth organic blob shape in teal.'),
    ('dot-grid', 'ตารางจุด', 'A square grid of small light-blue dots.'), ('wavy-line', 'เส้นคลื่น', 'One thick wavy line in royal blue.'),
    ('ring', 'วงแหวน', 'One thick ring in gold.'), ('half-circle', 'ครึ่งวงกลม', 'One half circle in sky blue.'),
    ('arch', 'ซุ้มโค้ง', 'One arch shape in teal.'), ('squiggle', 'เส้นขยุกขยิก', 'One playful squiggle line in navy.'),
    ('sparkle', 'ประกายสี่แฉก', 'One four-pointed sparkle in gold.'), ('triangles', 'กลุ่มสามเหลี่ยม', 'Three small triangles of different sizes in blue tones.'),
])
batch('ของตกแต่งงานนำเสนอ', 'S4', 'decor', 'ของตกแต่ง', [
    ('ribbon-banner', 'แถบริบบิ้นว่าง', 'One blank ribbon banner in navy with folded ends.'), ('badge', 'ป้ายตราว่าง', 'One blank round badge with a gold rim.'),
    ('rounded-frame', 'กรอบมุมมน', 'One empty rounded-rectangle frame with a thin navy border.'), ('corner-geo', 'มุมเรขาคณิต', 'A geometric corner decoration made of lines and dots.'),
    ('divider', 'เส้นแบ่ง', 'One horizontal divider line with a small diamond in the middle.'), ('confetti', 'คอนเฟตติ', 'A small cluster of navy, blue and gold confetti.'),
    ('curved-arrow', 'ลูกศรโค้ง', 'One curved arrow.'), ('straight-arrow', 'ลูกศรตรง', 'One straight bold arrow pointing right.'),
    ('speech-bubble', 'กล่องคำพูดว่าง', 'One empty speech bubble.'), ('laurel', 'ช่อมะกอก', 'One laurel wreath in gold.'),
])
batch('พื้นหลังองค์กร 3:2', 'S4', 'corporate-bg', 'พื้นหลังองค์กร', [
    (s, t, d, '3:2', 'scene', sp) for s, t, d, sp in [
        ('waves-bottom', 'คลื่นด้านล่าง', 'Layered smooth waves in navy, blue and teal along the bottom on a white background.', 'Leave the upper two thirds empty for text.'),
        ('geo-corners', 'มุมเรขาคณิต', 'Geometric shapes in the top-left and bottom-right corners on a white background.', 'Leave the centre empty for text.'),
        ('soft-blobs', 'ก้อนสีนุ่ม', 'Large soft blobs in light blue and teal at the edges on a white background.', 'Leave the centre empty for text.'),
        ('dot-grid', 'ตารางจุดและรูปทรง', 'A light dot grid with a few circles and lines at the edges.', 'Leave the centre empty for text.'),
        ('gold-lines', 'เส้นทองหรูหรา', 'Thin elegant gold lines and curves at the corners on a navy background.', 'Leave the centre empty for text.'),
        ('city-silhouette', 'เงาเมือง', 'A light-blue city silhouette along the bottom on a white background.', 'Leave the upper two thirds empty for text.'),
        ('network', 'เส้นเครือข่าย', 'Connected dots and lines like a network on the right side, navy background.', 'Leave the left half empty for text.'),
        ('paper-layers', 'กระดาษซ้อนชั้น', 'Paper-cut layered curves in blue tones along the bottom-left.', 'Leave the upper right area empty for text.'),
    ]
])
batch('ไอคอนเงิน', 'S5', 'money', 'ไอคอนเงิน', [
    ('coin-stack', 'กองเหรียญ', f'Three stacks of coins. {NOSYM}'), ('banknotes', 'ปึกธนบัตร', f'A small stack of plain banknotes. {NOSYM}'),
    ('wallet', 'กระเป๋าสตางค์', 'An open wallet with a card inside.'), ('piggy', 'กระปุกออมสิน', 'A piggy bank.'),
    ('money-bag', 'ถุงเงิน', f'A tied money bag. {NOSYM}'), ('gold-bar', 'ทองคำแท่ง', f'Two stacked gold bars. {NOSYM}'),
    ('falling-coins', 'เหรียญร่วง', f'Coins falling into an open hand. {NOSYM}'), ('savings-jar', 'โหลออมเงิน', f'A glass jar with coins. {NOSYM}'),
    ('exchange', 'แลกเงิน', f'Two coins with two circular arrows around them. {NOSYM}'), ('receipt', 'ใบเสร็จ', 'A receipt with plain lines instead of text.'),
])
batch('ไอคอนธนาคาร', 'S5', 'banking', 'ไอคอนธนาคาร', [
    ('bank', 'อาคารธนาคาร', f'A bank building with columns. {NOSYM}'), ('card', 'บัตร', 'A credit card with a chip and plain lines (no numbers).'),
    ('atm', 'ตู้ ATM', 'An ATM machine with a blank screen.'), ('qr-pay', 'จ่ายด้วย QR', 'A smartphone showing a simple abstract square pattern like a QR code.'),
    ('mobile-banking', 'แอปธนาคาร', 'A smartphone with a blank screen and a small shield.'), ('contactless', 'จ่ายแบบแตะ', 'A card with contactless wave lines.'),
    ('vault', 'ตู้เซฟ', 'A round bank vault door.'), ('key', 'กุญแจ', 'One key.'),
    ('shield-check', 'โล่ความปลอดภัย', 'A shield with a check mark.'), ('lock', 'แม่กุญแจ', 'A closed padlock.'),
])
batch('ไอคอนการเงินและธุรกิจ', 'S5', 'finance', 'ไอคอนการเงิน', [
    ('bar-chart', 'กราฟแท่ง', 'A rising bar chart with three bars, no labels.'), ('pie-chart', 'กราฟวงกลม', 'A pie chart with three slices, no labels.'),
    ('line-up', 'กราฟเส้นขาขึ้น', 'A line chart going up with an arrow, no labels.'), ('target', 'เป้าหมาย', 'A target with an arrow in the centre.'),
    ('coin-plant', 'ต้นไม้เหรียญ', f'A small plant growing from a coin stack. {NOSYM}'), ('report', 'เอกสารรายงาน', 'A document with plain lines and a small chart (no text).'),
    ('calendar', 'ปฏิทิน', 'A calendar page with an empty grid (no numbers).'), ('hourglass', 'นาฬิกาทราย', 'An hourglass.'),
    ('handshake', 'จับมือ', 'Two hands shaking.'), ('briefcase', 'กระเป๋าเอกสาร', 'A briefcase.'),
])
batch('ไอคอนเป้าหมายชีวิตและประกัน', 'S5', 'life-goals', 'ไอคอนเป้าหมายชีวิต', [
    ('house', 'บ้าน', 'A house.'), ('car', 'รถยนต์', 'A car, side view.'), ('graduation', 'การศึกษา', 'A graduation cap.'),
    ('health', 'สุขภาพ', 'A heart with a pulse line.'), ('umbrella', 'ความคุ้มครอง', 'An umbrella over a small family of three simple figures.'),
    ('travel', 'ท่องเที่ยว', 'An airplane.'), ('family', 'ครอบครัว', 'Three simple figures: two adults and a child.'),
    ('wedding', 'แต่งงาน', 'Two linked rings.'), ('baby', 'ลูกน้อย', 'A baby stroller.'), ('retirement', 'เกษียณ', 'A rocking chair.'),
])
batch('เทศกาลและโอกาสพิเศษ', 'S4', 'festive', 'เทศกาล', [
    ('fireworks', 'พลุ', 'Two bursting fireworks in gold and blue.'), ('lanterns', 'โคมไฟ', 'Three hanging round lanterns.'),
    ('gift', 'กล่องของขวัญ', 'One navy gift box with a gold ribbon.'), ('red-envelope', 'ซองอั่งเปา', 'One red envelope with a plain gold pattern (no characters).'),
    ('christmas-tree', 'ต้นคริสต์มาส', 'One simple decorated Christmas tree.'), ('lotus-offering', 'พานดอกบัว', 'A tray with lotus flowers.'),
    ('balloons', 'ลูกโป่ง', 'Three balloons in navy, blue and gold.'), ('trophy', 'ถ้วยรางวัล', 'One gold trophy without engraving.'),
    ('cake', 'เค้กฉลอง', 'A celebration cake with three candles.'), ('party-popper', 'ปาร์ตี้ป๊อปเปอร์', 'A party popper with confetti.'),
])
batch('กระปุกออมสิน แบบธนาคาร', 'S5', 'piggy', 'กระปุกออมสิน', [
    ('front', 'กระปุกหน้าตรง', f'One piggy bank seen from the front, round and simple, with a coin slot on top. {NOSYM}'),
    ('coin-stack', 'กระปุกกับกองเหรียญ', f'One piggy bank standing next to two short stacks of coins. {NOSYM}'),
    ('shield', 'กระปุกกับโล่', f'One piggy bank with a small shield with a check mark in front of it (safe savings). {NOSYM}'),
    ('growth', 'กระปุกกับลูกศรขึ้น', f'One piggy bank with a rising arrow curving up behind it. {NOSYM}'),
    ('sprout', 'กระปุกต้นกล้า', f'One piggy bank with a small green sprout with two leaves growing from the coin slot. {NOSYM}'),
    ('hand-coin', 'มือหยอดเหรียญ', f'One hand dropping one coin into the slot of one piggy bank. {NOSYM}'),
    ('lock', 'กระปุกกับแม่กุญแจ', f'One piggy bank with a closed padlock hanging on its side. {NOSYM}'),
    ('card', 'กระปุกกับบัตร', f'One piggy bank with one bank card (chip only, no numbers) leaning against it. {NOSYM}'),
])
batch('กระปุกออมสิน แบบน่ารัก', 'S3', 'piggy', 'กระปุกออมสิน', [
    ('pink-happy', 'หมูชมพูยิ้ม', f'One pink piggy bank with a happy closed-eye smile and rosy cheeks, one gold coin above the slot. {NOSYM}'),
    ('blue-smile', 'หมูน้ำเงินยิ้ม', f'One royal blue piggy bank with a friendly smile and a light blue snout. {NOSYM}'),
    ('gold', 'หมูทอง', f'One shiny gold piggy bank with a small navy ribbon bow on its head. {NOSYM}'),
    ('wink-coin', 'หมูขยิบตาถือเหรียญ', f'One pink piggy bank winking and holding one gold coin with its front hoof. {NOSYM}'),
    ('coin-pile', 'หมูนั่งบนกองเหรียญ', f'One pink piggy bank sitting on top of a small pile of gold coins. {NOSYM}'),
    ('wings', 'หมูมีปีก', f'One pink piggy bank with two small white wings, floating happily. {NOSYM}'),
    ('grad-cap', 'หมูใส่หมวกรับปริญญา', f'One mint green piggy bank wearing a small navy graduation cap (saving for education). {NOSYM}'),
    ('mom-baby', 'หมูแม่ลูก', f'Exactly two piggy banks side by side: one big pink piggy bank and one small light pink piggy bank, both smiling. {NOSYM}'),
])

# ---- Set 3: vendors, markets, buildings, city corners, people — 5 groups x 20, each drawn twice (S6 detailed, S7 minimal)
NOTEXT = 'Signs, awnings, boxes and bags are plain with no writing.'
TOP = 'Leave the upper third of the image calm and simple for a title.'
def sc(slug, th, desc, space=TOP):
    return (slug, th, desc, '3:2', 'scene', space)
VENDORS = [
    ('fruit', 'แม่ค้าผลไม้', 'A middle-aged woman vendor in a floral short-sleeved blouse and a striped apron, selling mangoes and oranges from a wooden cart, full body.'),
    ('noodle', 'พ่อค้าก๋วยเตี๋ยว', 'A man in a white T-shirt, dark apron and a cloth headband cooking noodles at a small street noodle cart with a pot and bowls, full body.'),
    ('garland', 'แม่ค้าพวงมาลัย', 'A young woman with long tied-back hair in a pastel blouse, threading jasmine garlands at a small table full of garlands.'),
    ('grill', 'แม่ค้าหมูปิ้ง', 'An older woman in a loose shirt and a patterned sarong, fanning a small charcoal grill with pork skewers, sitting on a low stool.'),
    ('coffee', 'พ่อค้ากาแฟ', 'A young man with short hair in a denim apron and a cap, pouring iced coffee at a small mobile coffee stand.'),
    ('vegetable', 'ลุงขายผัก', 'An elderly man in a straw hat, a faded short-sleeved shirt and rolled-up trousers, with two woven baskets full of vegetables.'),
    ('dessert', 'แม่ค้าขนมไทย', 'A woman with a neat bun in a light blue blouse, arranging colourful Thai desserts in round trays on a table.'),
    ('papaya-salad', 'แม่ค้าส้มตำ', 'A plump woman in a loose T-shirt and a checked sarong, pounding papaya salad in a clay mortar at a small stall.'),
    ('fish', 'พ่อค้าปลา', 'A sturdy man in a sleeveless shirt, rubber boots and a long plastic apron, with a tray of fish on ice.'),
    ('coconut', 'พ่อค้ามะพร้าว', 'A slim young man in a tank top and shorts, opening a green coconut at a cart piled with coconuts.'),
    ('flowers', 'แม่ค้าดอกไม้', 'A woman in a cardigan and long skirt with buckets of roses and sunflowers around her.'),
    ('clothes', 'แม่ค้าเสื้อผ้า', 'A young woman in a hijab and a long tunic, hanging shirts on a clothes rack at her stall.'),
    ('fried-chicken', 'พ่อค้าไก่ทอด', 'A chubby middle-aged man with glasses in a polo shirt, frying chicken in a big wok at a street cart.'),
    ('bubble-tea', 'แม่ค้าชานมไข่มุก', 'A teenage girl with a ponytail in a cap and apron, shaking a cup of bubble tea at a small kiosk.'),
    ('mango-sticky-rice', 'ยายขายข้าวเหนียวมะม่วง', 'A grandmother with grey hair in a traditional Thai lace-neck blouse, slicing mango next to a basket of sticky rice.'),
    ('roti', 'พ่อค้าโรตี', 'A bearded man in a white kufi cap and a short-sleeved shirt, flipping roti on a flat griddle cart.'),
    ('steamed-buns', 'พ่อค้าซาลาเปา', 'A man in a white chef jacket and a small white cap, lifting the lid of stacked bamboo steamers with buns.'),
    ('live-seller', 'แม่ค้าไลฟ์ขายของ', 'A young woman with dyed brown hair in a trendy oversized shirt, holding up a dress in front of a phone on a tripod.'),
    ('ice-cream', 'พ่อค้าไอติม', 'A man in a bucket hat and striped shirt pushing a small ice cream cart with a bell.'),
    ('grocery', 'เจ้าของร้านโชห่วย', 'A middle-aged woman with short hair and reading glasses standing behind a counter of a small grocery shop with shelves of goods.'),
]
MARKETS = [
    sc('morning', 'ตลาดเช้า', 'A morning market lane with stalls under colourful awnings on both sides and a few shoppers.'),
    sc('floating', 'ตลาดน้ำ', 'A Thai floating market: a canal with two wooden boats loaded with fruit, vendors in straw hats, wooden houses on the bank.'),
    sc('night', 'ตลาดนัดกลางคืน', 'A night market with string lights, food stalls and a few people walking.'),
    sc('wet-market', 'ตลาดสด', 'Inside a fresh market hall: rows of stalls with vegetables, fruit and fish under hanging lamps, a few shoppers.'),
    sc('railway', 'ตลาดริมทางรถไฟ', 'A market along railway tracks with umbrellas and awnings over stalls on both sides of the rails.'),
    sc('flower-market', 'ตลาดดอกไม้', 'A flower market lane full of buckets of colourful flowers and jasmine garlands.'),
    sc('street-food', 'ซอยสตรีทฟู้ด', 'A narrow street food alley with carts, small plastic tables and stools, and steam rising from pots.'),
    sc('weekend', 'ตลาดนัดสุดสัปดาห์', 'A weekend market with rows of white tents, clothes racks and handicraft stalls.'),
    sc('riverside', 'ตลาดริมน้ำ', 'A riverside market with wooden walkways, old wooden shops and a calm river.'),
    sc('rainy', 'ตลาดวันฝนตก', 'A market on a rainy day with shoppers under umbrellas and wet reflective pavement.'),
    ('fruit-stall', 'แผงผลไม้', 'One empty fruit stall with a striped awning and wooden crates of mangoes, bananas and oranges. No people.'),
    ('vegetable-stall', 'แผงผัก', 'One empty vegetable stall with baskets of greens, tomatoes, chillies and a small hanging scale. No people.'),
    ('fish-stall', 'แผงปลา', 'One empty fish stall with fish and shrimp on crushed ice in metal trays. No people.'),
    ('flower-stall', 'แผงดอกไม้', 'One empty flower stall with buckets of roses, lotus and sunflowers. No people.'),
    ('clothes-stall', 'แผงเสื้อผ้า', 'One empty clothes stall with a rack of shirts and folded clothes on a table under a tent. No people.'),
    ('food-cart', 'รถเข็นอาหาร', 'One empty street food cart with a glass cabinet, a pot and a small umbrella. No people.'),
    ('dessert-stall', 'แผงขนม', 'One empty Thai dessert stall with round trays of colourful sweets and banana-leaf packets. No people.'),
    ('coffee-cart', 'รถกาแฟ', 'One small mobile coffee cart with a coffee machine and cups. No people.'),
    ('tables-stools', 'โต๊ะและเก้าอี้ตลาด', 'One small metal table with two plastic stools and a bowl of noodles on it. No people.'),
    ('umbrella-stall', 'แผงร่มใหญ่', 'One small stall under a big round market umbrella with baskets of goods. No people.'),
]
BUILDINGS = [
    ('office-tower', 'ตึกสำนักงาน', 'One modern glass office tower with a small plaza and two trees in front.'),
    ('bank-branch', 'สาขาธนาคาร', 'One small modern bank branch storefront with glass doors, a blank sign board and two potted plants.'),
    ('shophouse', 'ตึกแถวเก่า', 'One old three-storey Thai shophouse with folding shutters, a balcony and potted plants.'),
    ('wooden-house', 'บ้านไม้ไทย', 'One traditional Thai wooden house on stilts with a steep roof.'),
    ('condo', 'คอนโด', 'One modern condominium tower with balconies.'),
    ('mini-mart', 'ร้านสะดวกซื้อ', 'One small convenience store with glass front and a blank sign (no brand).'),
    ('cafe', 'คาเฟ่', 'One small cafe building with large windows, an awning and outdoor seats.'),
    ('temple', 'วัดไทย', 'One Thai temple hall with layered roofs and golden roof ornaments.'),
    ('school', 'อาคารเรียน', 'One three-storey school building with a flagpole without flag text.'),
    ('hospital', 'โรงพยาบาล', 'One modern hospital building with an entrance canopy and a blank sign (no cross symbol).'),
    ('mall', 'ห้างสรรพสินค้า', 'One large modern shopping mall with a glass facade and a blank sign.'),
    ('train-station', 'สถานีรถไฟ', 'One classic train station building with arched windows and a clock without numbers.'),
    ('warehouse', 'โกดัง', 'One warehouse building with a roller door and stacked boxes in front.'),
    ('post-office', 'ที่ทำการไปรษณีย์', 'One small post office building with a blank sign and a mailbox in front.'),
    ('government', 'อาคารราชการ', 'One white government building with columns and wide front steps.'),
    ('family-house', 'บ้านเดี่ยว', 'One modern two-storey family house with a small garden and a gate.'),
    ('townhouse', 'ทาวน์เฮาส์', 'One row of three identical modern townhouses.'),
    ('sino-portuguese', 'ตึกชิโนโปรตุกีส', 'One colourful Sino-Portuguese style shophouse with arched windows and decorative details.'),
    ('skyscrapers', 'กลุ่มตึกสูง', 'A group of three tall modern skyscrapers of different heights.'),
    ('clock-tower', 'หอนาฬิกา', 'One clock tower with a clock face without numbers.'),
]
CITY = [
    sc('corner-cafe', 'หัวมุมถนนกับคาเฟ่', 'A city street corner with a small cafe, trees on the pavement, a zebra crossing and two pedestrians.'),
    sc('skyline', 'เส้นขอบฟ้าเมือง', 'A modern city skyline at dusk with tall office towers and a river in front.', 'Leave the upper half of the sky empty.'),
    sc('shophouse-row', 'แถวตึกแถว', 'A row of four old Thai shophouses with shutters, balconies, potted plants and a few hanging lanterns.', 'Leave the sky area at the top empty.'),
    sc('crossing', 'ทางม้าลายชั่วโมงเร่งด่วน', 'A busy zebra crossing with office workers crossing the street in the morning.'),
    sc('park', 'สวนสาธารณะในเมือง', 'A city park with a lake, trees, a jogging path and office towers in the background.'),
    sc('riverside', 'ทางเดินริมแม่น้ำ', 'A riverside promenade with benches, lamps and boats on the river.'),
    sc('skytrain', 'รถไฟฟ้าลอยฟ้า', 'An elevated skytrain passing over a city road with cars below.'),
    sc('bus-stop', 'ป้ายรถเมล์', 'A city bus stop with a shelter, two people waiting and a bus arriving.'),
    sc('soi', 'ซอยเล็กในเมือง', 'A small narrow city alley with potted plants, motorbikes parked and hanging electric wires.'),
    sc('rooftop', 'วิวจากดาดฟ้า', 'A view from a rooftop terrace with plants over a city of buildings.'),
    sc('rainy-street', 'ถนนวันฝนตก', 'A city street in the rain with people under umbrellas and reflections on the road.'),
    sc('night-city', 'เมืองยามค่ำคืน', 'A city street at night with glowing windows and street lights.'),
    sc('motorbike-taxi', 'วินมอเตอร์ไซค์', 'A motorbike taxi stand at the mouth of a soi with riders in plain vests (no numbers) waiting.'),
    sc('canal-bridge', 'คลองกับสะพาน', 'A city canal with a small arched bridge, trees and old houses along the water.'),
    sc('plaza', 'ลานกลางเมือง', 'A city plaza with a fountain, benches and a few people walking.'),
    sc('office-district', 'ย่านสำนักงานยามเช้า', 'An office district in the morning with glass towers and people walking to work.'),
    sc('bike-lane', 'ถนนมีเลนจักรยาน', 'A tree-lined city street with a bike lane and one cyclist.'),
    sc('old-town', 'ย่านเมืองเก่า', 'An old town street with colourful old shophouses and red lanterns overhead.'),
    sc('intersection', 'สี่แยกในเมือง', 'A city intersection seen from above with cars, traffic lights and crossings (signs blank).'),
    sc('footbridge', 'สะพานลอยคนข้าม', 'A pedestrian footbridge over a wide city road with people walking on it.'),
]
PEOPLE = [
    ('shopper-basket', 'ลูกค้าถือตะกร้า', 'A young woman in a casual T-shirt and jeans, with a woven shopping basket on her arm, choosing tomatoes, full body.'),
    ('family-shopping', 'ครอบครัวจ่ายตลาด', 'Exactly three people walking together: a father, a mother and a child, carrying shopping bags with vegetables, full body.'),
    ('grandma-shopping', 'คุณยายจ่ายตลาด', 'An elderly woman with short grey hair in a modest blouse and long skirt, carrying a cloth bag and a folded umbrella, full body.'),
    ('handoff', 'แม่ค้ายื่นของให้ลูกค้า', 'Exactly two people: a smiling woman vendor behind a small counter handing a paper bag to a smiling woman customer in office clothes.'),
    ('qr-payment', 'ลูกค้าสแกนจ่าย', 'Exactly two people: a woman vendor holding up a small stand with an abstract square pattern like a QR code, and a young man in a polo shirt scanning it with his smartphone.'),
    ('rider', 'ไรเดอร์ส่งของ', 'A delivery rider in a jacket and helmet sitting on a scooter with a plain square delivery box on the back.'),
    ('office-woman', 'สาวออฟฟิศถือกาแฟ', 'A woman in a blazer and pencil skirt holding a coffee cup and a handbag, walking, full body.'),
    ('businessman', 'นักธุรกิจคุยโทรศัพท์', 'A man in a grey suit and tie talking on his phone while holding a briefcase, full body.'),
    ('university-student', 'นักศึกษา', 'A university student in a white shirt and black skirt with a backpack and books, full body.'),
    ('pregnant-woman', 'คุณแม่ตั้งครรภ์', 'A pregnant woman in a loose maxi dress holding a small shopping bag, full body.'),
    ('wheelchair', 'ชายนั่งวีลแชร์', 'A man in a wheelchair wearing a casual shirt, smiling, holding a shopping bag on his lap.'),
    ('father-shoulders', 'พ่อขี่คอลูก', 'Exactly two people: a father carrying his small daughter on his shoulders.'),
    ('friends', 'เพื่อนวัยรุ่น', 'Exactly two teenage friends in casual streetwear laughing and holding bubble tea cups.'),
    ('tourist', 'นักท่องเที่ยว', 'A foreign tourist with a big backpack, a sun hat and a camera, looking at a folded map.'),
    ('cyclist', 'พนักงานปั่นจักรยาน', 'An office worker in a shirt and trousers riding a bicycle with a bag in the front basket.'),
    ('grandma-grandchild', 'ยายจูงหลาน', 'Exactly two people: a grandmother holding hands with her small grandson.'),
    ('hijab-shopper', 'หญิงมุสลิมจ่ายตลาด', 'A woman in a hijab and long dress carrying a basket of vegetables, full body.'),
    ('jogger', 'คนวิ่งออกกำลังกาย', 'A middle-aged man in sportswear and running shoes jogging.'),
    ('stroller', 'แม่เข็นรถเข็นเด็ก', 'A young mother in a T-shirt and jeans pushing a baby stroller.'),
    ('hoodie', 'หนุ่มถือโน้ตบุ๊ก', 'A young man in a hoodie and sneakers carrying a laptop bag and looking at his phone, full body.'),
]
def concept(items):
    return [(x[0], x[1], f'{x[2]} {NOTEXT}', *x[3:]) for x in items]
ANCHOR_VENDOR = f'A woman vendor in her forties in a checked blouse and an apron, arranging bunches of bananas on a small wooden table, full body. {NOTEXT}'
ANCHOR_SHOP = f'A small two-storey wooden Thai shop house with an open front, shelves of goods and potted plants. No people. {NOTEXT}'
batch('ภาพตั้งต้นสไตล์แม่ค้าและเมือง (ทำก่อนชุด 56–65)', 'MIX', 'anchor', 'ภาพตั้งต้น', [
    ('S6|anchor-vendor', 'แม่ค้ากล้วย (มีรายละเอียด)', ANCHOR_VENDOR), ('S6|anchor-shop', 'ร้านค้าไม้ (มีรายละเอียด)', ANCHOR_SHOP),
    ('S7|anchor-vendor', 'แม่ค้ากล้วย (มินิมอล)', ANCHOR_VENDOR), ('S7|anchor-shop', 'ร้านค้าไม้ (มินิมอล)', ANCHOR_SHOP),
])
for _st, _name in (('S6', 'การ์ตูนมีรายละเอียด'), ('S7', 'มินิมอลเรียบหรู')):
    batch(f'แม่ค้า ({_name})', _st, 'vendor', 'แม่ค้า', concept(VENDORS))
    batch(f'ตลาด ({_name})', _st, 'market', 'ตลาด', concept(MARKETS))
    batch(f'ตึกและอาคาร ({_name})', _st, 'building', 'ตึก', concept(BUILDINGS))
    batch(f'มุมเมือง ({_name})', _st, 'city', 'มุมเมือง', concept(CITY))
    batch(f'ผู้คน ({_name})', _st, 'people', 'ผู้คน', concept(PEOPLE))

# ---------------------------------------------------------------- write
def prompt_text(style, it, kind, aspect, space):
    rules = STICKER_RULES if kind == 'sticker' else SCENE_RULES.format(space=space or '')
    canvas = f'Canvas: {SIZE[aspect]}.'
    return f"{STYLES[style]['en']}\n\nSubject: {it}\n\n{canvas} {rules}"

def slugify(s):
    return re.sub(r'[^a-z0-9-]+', '-', s.lower()).strip('-')

items, files = [], []
os.makedirs(os.path.join(HERE, 'batches'), exist_ok=True)
for f in os.listdir(os.path.join(HERE, 'batches')):
    if f.endswith('.md'):
        os.remove(os.path.join(HERE, 'batches', f))
for bi, (title, style, cat, cat_th, lst) in enumerate(B):
    md = []
    bname = f'batch-{bi:02d}'
    md.append(f'# ชุดที่ {bi:02d} · {title}\n')
    styles_used = sorted({(x[0].split('|')[0] if '|' in x[0] else style) for x in lst})
    md.append(f"สไตล์: {', '.join(f'{s} {STYLES[s]['th']}' for s in styles_used)} · {len(lst)} ภาพ\n")
    md.append('**วิธีใช้** (ทำตามทุกครั้ง)\n')
    if cat == 'anchor':
        md.append(f"1. เปิดแชตใหม่ใน ChatGPT 1 แชตต่อ 1 สไตล์ ({', '.join(styles_used)}) ส่งคำสั่งทีละข้อ"
                  ' รอภาพเสร็จก่อนส่งข้อต่อไป\n'
                  '2. ภาพชุดนี้คือ "ภาพตั้งต้น" ที่จะใช้เป็นแบบของสไตล์ทั้งหมด ถ้าภาพไหนยังไม่สวย ให้สั่งสร้างใหม่จนพอใจก่อนไปชุดอื่น\n'
                  f'3. ดาวน์โหลดเป็น PNG แล้วตั้งชื่อไฟล์ตามที่ระบุ ใส่ไว้ในโฟลเดอร์ `illustrations/inbox/{bname}/`\n')
    else:
        md.append(f'1. เปิด **แชตใหม่** แล้ว **แนบภาพตั้งต้นของสไตล์ {style}** จากชุด {ANCHOR_BATCH[style]} (เช่น `{style.lower()}-anchor-*.png`) พร้อมพิมพ์ประโยคแรกนี้ก่อน:\n'
                  f'   > I will send you {len(lst)} separate image requests. Use exactly the same art style, line weight and colour palette as the attached reference image for every image. Make one image per request.\n'
                  '2. ส่งคำสั่งด้านล่าง **ทีละข้อ** รอภาพเสร็จก่อนส่งข้อต่อไป (อย่าส่งหลายข้อในข้อความเดียว จะทำให้ภาพมั่ว)\n'
                  f'3. ดาวน์โหลดเป็น PNG ตั้งชื่อไฟล์ตามที่ระบุ ใส่ไว้ในโฟลเดอร์ `illustrations/inbox/{bname}/`\n'
                  '4. ถ้าภาพมีตัวหนังสือ มือผิดรูป หรือไม่ตรงคำสั่ง ให้พิมพ์ "Please regenerate. Problems: …" แล้วระบุปัญหา\n')
    md.append('5. ครบชุดแล้วส่งภาพมาให้ Claude ตรวจ (หรือรัน `npm run illus:check -- illustrations/inbox/' + bname + '`) ก่อนนำเข้าทุกครั้ง\n')
    for ii, x in enumerate(lst):
        slug, th, desc = x[0], x[1], x[2]
        aspect = x[3] if len(x) > 3 else '1:1'
        kind = x[4] if len(x) > 4 else 'sticker'
        space = x[5] if len(x) > 5 else ''
        st = style
        if '|' in slug:
            st, slug = slug.split('|')
        fname = f'{st.lower()}-{cat}-{slugify(slug)}.png'
        if cat == 'anchor':
            fname = f'{st.lower()}-anchor-{slugify(slug.replace("anchor-", ""))}.png'
        text = prompt_text(st, desc, kind, aspect, space)
        md.append(f'\n---\n\n### {bi:02d}-{ii + 1:02d} · {th}\n\nไฟล์: `{fname}` · {SIZE[aspect]} · '
                  f"{'พื้นหลังโปร่งใส' if kind == 'sticker' else 'ภาพเต็มพื้นที่ (ฉาก)'} · สไตล์ {st}\n\n```text\n{text}\n```\n")
        items.append({'file': fname, 'batch': bname, 'style': st, 'cat': cat, 'catTh': cat_th, 'th': th, 'aspect': aspect,
                      'kind': kind, 'bg': 'transparent' if kind == 'sticker' else 'full', 'subject': desc, 'space': space})
    with open(os.path.join(HERE, 'batches', f'{bname}-{cat}.md'), 'w') as fh:
        fh.write('\n'.join(md))

with open(os.path.join(HERE, 'prompts.json'), 'w') as fh:
    json.dump({'styles': {k: v for k, v in STYLES.items()}, 'items': items}, fh, ensure_ascii=False, indent=1)
dupes = {f for f in [i['file'] for i in items] if [i['file'] for i in items].count(f) > 1}
assert not dupes, dupes
print(f'{len(items)} prompts in {len(B)} batches ({sum(1 for i in items if i["kind"] == "scene")} scenes)')
