# Wan 3.0 Prompt Guide

How to write prompts for `wan3.0-video`. Text-to-video, image-to-video, and reference-to-video share one prompt field. What changes is what the prompt must carry.

- No media attached: the words describe everything.
- A first frame already fixes the look: the prompt should mostly describe motion.
- References attached: the prompt assigns a role to each asset and directs the new shot.

Source: [Wan 3.0 Prompt Guide](https://wan30.video/wan-3-0-prompt-guide/). Updated October 10, 2026.

## How the model reads a prompt

- **Long prompts are allowed.** Limit is 20,000 characters. Anything beyond is truncated. Length is not the constraint. Clarity is.
- **Chinese and English are both supported.** Write in whichever language you can be most precise in.
- **The prompt may be rewritten.** `prompt_extend` is on by default and expands the text before generation. Short prompts benefit. Precise prompts can pick up details you did not ask for. In the wan30.video editor it stays on. Seed and the switch are API parameters.
- **Sound is generated with the picture.** Audio is on by default and does not change the price. Dialogue, ambience, and effects in the prompt are acted on.
- **Negatives go inside the prompt.** There is no separate `negative_prompt` parameter. End with a "Negative prompt list": only what must not appear. Leave it empty if nothing applies. Never repeat the positive prompt.
- **Settings live outside the prompt.** Resolution, aspect ratio, and duration are parameters. Typing "4K" or "60 fps" does nothing. Output tops out at 1080P, 30 fps. Clip length is 2–30 seconds.
- **Reference limits.** Up to 10 images, 5 videos, and 5 audio clips. Labels are numbered in upload order.

When the prompt says nothing about shots, lines, or music, the model improvises.

- **Shots.** It plans camera work from the story and may return one shot or several. Fix the count with `Shot 1 …, Shot 2 …` or `Shot 1 [0-3s] …`. To force one unbroken shot, write `generate a single shot` or `one continuous take`.
- **Lines.** Lines written as `X says: "…"` are kept word for word. With no lines, the model may add its own. To prevent that, write `no dialogue in the whole video`.
- **BGM.** Without a music description, the model picks music to suit the topic. For none, write `no background music`.

## Formula index

Formulas stack. A reference prompt with dialogue uses both the reference formula and the sound formula.

| Formula | Prompt = | Use it when |
| --- | --- | --- |
| Basic | Subject + Scene + Motion | First tries. Short, open prompts leave room to improvise. |
| Advanced | Subject + Scene + Motion + Aesthetic control + Stylization + Sound | You want control over look, texture, and storytelling. |
| Image-to-video / first-last frame | Motion + Camera movement | A first frame, or a first and last frame, already fixes subject, scene, and style. |
| Sound | Voice + Sound effects + Background music | Any clip with dialogue, effects, or music. |
| Reference | @Reference + Action + Lines | Uploaded images, video, or audio must stay consistent. |
| Multi-shot | Overall description + Shot number + Timestamp + Shot content | Several shots in one clip. |
| Video editing | Edit target + Edit action | Changing or extending an existing video. API only. |

## Basic formula

Subject + Scene + Motion. Who is where, doing what. Simple, free prompts tend to give more imaginative videos.

- **Subject:** the main thing on screen. A person, animal, plant, object, or something imagined.
- **Scene:** the environment around the subject, background and foreground, real or imagined.
- **Motion:** what the subject does and what else moves. Still, small, large, local, or whole-body.

```text
A red fox trots through a snowy birch forest at dawn, stops and sniffs the air as snowflakes drift down.
```

## Advanced formula

Add aesthetic control, stylization, and sound. Ask for more detail in subject, scene, and motion.

| Part | What to describe | Example |
| --- | --- | --- |
| Subject | Appearance details, as adjectives or short phrases | a celestial being from another world in tattered yet gorgeous clothing, strange wings made of ruin fragments spread behind her |
| Scene | Environment details, as adjectives or short phrases | a small greenhouse café, late afternoon, light rain on the glass |
| Motion | Amplitude, speed, and effect of the movement | swaying violently; moving slowly; shattered the glass |
| Aesthetic control | Light source, lighting environment, shot size, viewpoint, lens, camera movement | soft window light from the left, medium close-up, slow push in, shallow depth of field |
| Stylization | The visual style language | cyberpunk; line-art illustration; wasteland style |
| Sound | Background effects, music, lines, narration. Timbre can be described. | a low, blended voice; a cute voice |

```text
[Subject with 2–4 traits] [does a clear action, with speed] in [scene, time of day]. [Shot size], [camera movement], [lens or depth of field]. [Light source and color mood]. [Style]. [Speaker] says: "[line]" Lip sync. (or: No dialogue.) Sound: [ambience], [effects], [music or No background music.] Negative prompt list: [optional]
```

```text
A street cook in a red apron flips noodles in a smoking wok at a crowded night market in Taipei. Medium shot, slow push in toward the wok, shallow depth of field with lantern bokeh behind him. Warm orange light from the stall bulbs, steam catching the light. Sound: sizzling oil, metal spatula on the wok, crowd chatter in the background.
```

## Image-to-video and first-last frame

A first frame, or a first and last frame, already fixes subject, scene, and style. Spend the prompt on the dynamic process and the camera.

- Describe how elements in the image move, and control degree and speed with adjectives (quickly, slowly).
- Name camera moves such as "camera pushes in" or "camera moves left". To keep the camera still, stress "fixed camera".
- With two frames, describe the transition between them.
- Do not re-describe clothing, face, or the scene the image already shows.

```text
From the first frame: [subject] [starts / continues an action, with speed], then [second action]. Camera: [movement and pace, or fixed camera]. [What else moves: hair, fabric, water, crowd]. [Speaker] says: "[line]" Lip sync. (or: No dialogue.) Sound: [ambience], [effects], [music].
```

```text
She slowly turns her head toward the camera and smiles, then tucks a strand of hair behind her ear. Gentle wind moves her hair and the curtain behind her. Camera: very slow push in, no cuts. Sound: soft room tone, distant birdsong through the open window.
```

### First frame: ink-wash swordsman

A first-frame image sets the ink-wash style. Timestamped camera directions drive a 20-second fight. Cite the frame as `@Image1`.

```text
(0:00–0:03) Camera: medium shot. Image: keep the ink-wash bamboo forest of @Image1. A swordsman in a bamboo hat and ink-black robe stands as a silhouette in mist-wrapped, swaying bamboo. Action: his left hand rests lightly on his sword hilt; bamboo leaves drift down. Mood: silent and oppressive, with visible ink-bleed grain.
(0:03–0:08) Story: he senses killing intent. Camera: a fast push-in to a close-up under the hat: sharp, resolute eyes; an ink-wash bead of sweat slides down; his right hand slowly tightens on the hilt, knuckles whitening; the leaves fall faster.
(0:08–0:13) Camera: a fast orbit. Two assassins, also ink silhouettes, burst from the bamboo with hook swords and short blades, their movements made of flowing brushstrokes.
(0:13–0:18) Camera: handheld, high speed. He draws; the blade is a pure white ink crack. Strike one: a spinning slash meets the hooks in a burst of black-and-white calligraphic sparks. Strike two: a feint, a spring off a bamboo pole and a downward chop; the pole snaps into flying ink. Strike three: his blade tip at the other assassin's throat, ink cracking where the blades grind.
(0:18–0:20) Camera: slow motion to a freeze. His blade stops at an assassin's neck; the forest falls still; pull back to a medium shot as he sheathes the sword and the assassin falls.
Style note: keep the high-contrast black-and-white ink-painting style of the first frame; every movement should feel like a brushstroke; fast and detailed (ink drops, sparks, cracked ink).
```

### First and last frame: garden to car

Fixed opening and closing images. Four timestamped shots move from memory to the present.

```text
Shot 1: A beautiful past (00:00–00:08). 35mm film, a vintage sunlit garden. An elegant woman in a straw hat, black necklace and white dress stands before a wall of blooming roses. The breeze lifts her hair; she touches the brim of her hat, her gaze gentle and a little pensive. Slow push-in, natural light flares, soft warm tones, shallow depth of field, very delicate motion.
Shot 2: The turn (00:08–00:15). A cinematic close-up: she slowly takes off the straw hat and lowers her head with a hint of wistfulness and longing. A soft breeze passes and the light shifts slightly; a storytelling atmosphere, 35mm texture, deep and elegant, cinematic light.
Shot 3: Back to reality, in the car (00:15–00:23). From the back seat of a moving car: the same woman in profile, her arm resting on the door, gazing out of a rain-streaked window. Blurred greenery and light streak past; the car interior is dim but warm. A refined profile, strong cinematic emotion, real film grain, slow-motion feel, elegant and melancholic.
Shot 4: The last gaze (00:23–00:30). An extreme close-up: by the window she slowly closes her eyes, calm and at peace. Raindrops slide down the glass as focus shifts to them and she blurs out; the image slowly fades to black. A Wong Kar-wai–style cinematic mood, tender and fluid.
```

## Sound formula

Voice + Sound effects + Background music. Audio is generated in the same pass as the picture.

- **Voice:** what the character says, plus emotion, intonation, speed, timbre, and accent.
- **Sound effect:** the source, the action, and the ambient space.
- **Background music:** the score plus its style.

```text
A man is doing stand-up and says: "Study hard and make progress every day", in a relaxed tone, medium speed, a clear bright voice, American English.
```

```text
A small glass ball falls from the table onto a wooden floor with a "thud", in a quiet room.
```

```text
A rainy night, a gloomy narrow corridor with a window at the end, with suspense-style background music.
```

## Reference formula

@Reference + Action + Lines.

- **@Reference:** cite assets with @, numbered in upload order: `@Image1`, `@Video2`, `@Audio1`. Cite the same asset several times to say exactly what it is for. `Image 1` and `@Image1` both work. Pick one spelling and use it consistently. This guide uses `Image 1` except where an example uses `@`.
- **Action:** the referenced subject's motion. Still, a change of expression, body movement, movement from an outside force, or moving through space.
- **Lines:** what it says, one speaker or a conversation. Lines can borrow a voice: `voice timbre references @Audio1`.
- **Video timing reference:** say what to borrow from a video (motion, camera movement, or effects). Example: `follow the camera movement of @Video1`.
- **3D previz reference:** upload a rough 3D preview and ask to turn the 3D preview video into a finished shot, replacing the preview subject with the character.

```text
Image 1 is [character]. Image 2 is [product / location]. Voice timbre references Audio 1. [Scene: who does what, where]. [Shot size + movement]. [Light]. Keep [face / logo / materials] consistent with Image 1 and Image 2. [Character] says: "[line]" Lip sync. Sound: [ambience, music].
```

```text
A whimsical fairy-tale scene. @Image1 hops and plays on the grass; @Image2 plays piano under an apple tree nearby; an apple falls on @Image2's head; @Image1, with the voice timbre of @Audio1, happily points at @Image2 and says: "You're going to become a scientist!"
```

```text
Image 1 is the founder, a man in his 30s with a short beard and a navy sweater. Image 2 is the product, a matte white ceramic coffee dripper. He sets the dripper on a wooden counter, pours hot water in a slow spiral and watches the coffee drip. Medium shot, slow arc from left to right, soft morning window light. Keep his face and the dripper's shape and logo consistent with Image 1 and Image 2. Sound: kettle pour, quiet café ambience.
```

### Three references, one seamless transition

A child, an apartment entryway, and a fantasy street from three images, joined across three timed segments with no cuts. Each segment says to continue seamlessly from the last frame.

```text
Segment 1 [0–5s]: one continuous, photoreal cinematic shot. In the modern apartment entryway from Image 2, the child from Image 1 stands at center at a slight angle, smiles at the camera and waves for the viewer to follow, a dimple appearing on his right cheek. He lowers his arm, turns smoothly away <two footsteps on the wooden floor>, walks to the wood-grain front door and turns the black smart-lock handle with his left hand <a mechanical click>, slowly opening the door inward. The camera stays completely still for this first part; his look and clothes stay consistent; no hard cuts.
Segment 2 [5–10s]: continue seamlessly from the last frame of the previous segment, with the same character, clothes, entryway and camera position. He opens the door fully and warm, damp yellow light spills in. Outside is the magic street from Image 3: a wet cobblestone lane receding between tall Gothic spires, wrought-iron signs, warm gas lanterns in every shop window <distant bells>. He pauses in the doorway and looks back over his left shoulder, his smile turning to curious excitement. As the camera crosses the threshold, the warm interior tones give way to orange lamplight and blue dusk, with space and lighting staying physically continuous (a low cello melody enters with harp plucks). No hard cuts.
Segment 3 [10–15s]: continue seamlessly from the last frame; the camera is now through the doorway. He steps onto the wet cobbles <crisp footsteps on wet stone> and the camera follows smoothly behind him deep into the lane, shop windows lighting his gray sweater, puddles reflecting the lanterns. End on a deep wide shot with his back centered between the wet cobbles and the Gothic spire. No hard cuts; a seamless shift from realism to dark fantasy.
```

## Multi-shot formula

Overall description + Shot number + Timestamp + Shot content.

- **Overall description:** story theme, narrative style, main emotion, or key event.
- **Shot number:** number each shot.
- **Timestamp:** a time range for each shot.
- **Shot content:** action, lines, expression, and posture, written like a single-shot prompt.

```text
This story, told in the third person, is a short drama about giving up and finding hope again.
Shot 1 [0-3s] A boy sits alone in a corner of the playground, looking down at a letter in his hand, then sighs softly, eyes full of confusion.
Shot 2 [4-6s] Hard cut, fixed camera, focus on the boy's eyes, glistening with tears, lost and helpless.
Shot 3 [7-10s] Hard cut, the scene moves to a simple classroom. A girl with gentle but firm eyes, in plain clothes, walks over with a warm, steady smile and comforts him.
```

### 3D animation: the glowing lake

Four shots, hard cuts, a cool night palette, and an audio brief that rules out speech. Shots can be numbered without timestamps when the count and cuts are explicit. Prefer timestamps when timing matters. See [Multi-shot rules](#multi-shot-rules).

```text
A four-shot 3D animated fantasy short that moves from a cautious approach to the reveal of a giant creature to an awed stare: quiet, mysterious, wondrous.
Setting: a shallow lake in a forest at night, calm water ringed by tall trees, glowing petals floating on the surface, a thin mist.
Palette: teal-blue, deep green and moonlight white, mostly cool tones with blue-white highlights from glowing plants; medium saturation, medium-high contrast.
Subjects: a young explorer and a giant transparent plant in the middle of the lake. The explorer is a slim boy with short light hair and freckles, in light expedition gear, holding a small oil lamp.
Shot 1: medium-wide establishing shot; he steps across stones from the right toward the center of the lake as the camera slowly pushes in.
Shot 2: hard cut to a medium shot from behind, tracking him as ripples spread and floating petals drift aside.
Shot 3: cut to a medium shot of the center of the lake; concentric ripples grow denser and a giant transparent plant slowly rises, liquid light flowing inside it, its leaves casting shimmering reflections as they unfold.
Shot 4: cut to a side medium close-up; he stops with one foot on each of two stones, lowers his lamp, and his face turns from wary to wide-eyed amazement as he stares at the plant.
Audio: ambience and music only, no speech: night insects, soft water, a low resonance as the plant rises, ethereal synths and strings.
```

## Video editing formula

API only. The wan30.video editor does not offer editing or extension.

Edit target + Edit action. The lead-in `Edit the video:` is optional. One change per request is most stable. A change can be limited to a time range such as `4-6s`.

| Edit type | Example wording |
| --- | --- |
| Add, change, or delete an element | the man puts on a red hat; replace the cat with a dog; remove the cat on the grass |
| Element edit from an image | change the man's clothes in the video to the red coat in the image; have the man in the video wear the clothes in @Image1 and the trousers in @Image2 |
| Global edit (style, light, color, weather) | make the video overcast; change to warm tones; change the video to a 2D cartoon style. Add "keep everything else unchanged" if needed. |
| Timing edit (actions) | have the man in the video pick up the cup and take a sip |
| Timing edit (lines) | keep the character's timbre and tone, and change what the girl says to: "Hello World" |
| Extension | Only what happens next: the man keeps walking forward and suddenly trips and falls |

Extension can run forward from the last frame, backward, or both. Restate character traits, clothing, and scene. Keep input plus output within 30 seconds. Extension prompts can also read `Extend Video 1 by 15s`.

## Prompt anatomy

Section order for a long prompt. Every section is optional. A single-shot clip skips the shot numbers. A clip without speech should say `No dialogue`.

```text
[Overall description: theme, perspective, mood]
[Reference citations: Image 1 is …, Voice timbre references Audio 1]
Shot 1 [0-3s]: [subject, scene, motion, camera and look]
Shot 2 [3-6s]: …
[Dialogue: Speaker says: "line"] Lip sync.
[Sound effects / BGM, or: No background music.]
[Style and mood]
Negative prompt list: [only what must not appear]
```

Each shot line is where the advanced formula goes: subject, scene, motion, and aesthetic control. Subject, motion, and scene decide whether it is the right clip. Camera, light, and sound decide whether it looks and sounds directed. Once you make more than one clip of the same character or product, add a keep line such as `keep her face and coat consistent with Image 1`.

Lead with subject and action inside each shot.

## Prompt length

Match length to clip length and the number of things that happen. There is no documented ideal word count.

- The limit is 20,000 characters.
- `prompt_extend` expands short prompts, so a one-line prompt still produces a detailed clip.
- A short prompt hands the details to the rewriter. A longer prompt keeps them in your hands.
- Plan roughly one clear action per 3 to 5 seconds, and give each action its own sentence. That matches the multi-shot pace of 2 to 5 seconds per shot.

| Clip length | Suggested beats or shots | Prompt shape |
| --- | --- | --- |
| 2–5 s | 1 action | 1–3 sentences: subject, action, camera. Let prompt extension fill in texture. |
| 6–10 s | 1–2 actions | A short paragraph covering the six parts of the advanced formula. |
| 11–20 s | 3–6 shots of 2–5 s | Timestamped shots (`Shot 1 [0-4s] …`), one or two sentences each, plus one continuous sound line. |
| 21–30 s | 6–10 shots of 2–5 s | Timestamped shots that run end to end, with a repeated subject description. |

If you only have a mood or a concept, a short prompt plus prompt extension is a fast way to explore. Generate at 480p, keep what works, and write it back into a longer prompt for the final run.

## Camera control

One shot size plus one movement per beat. Add a pace word to every movement: slow, steady, quick, sudden. "Push in" alone can be anywhere from a drift to a lunge. Do not stack two movements in one beat ("orbit while craning up and zooming"). If you need both, give each its own beat.

### Shot sizes

| Term | What it frames | Use it for |
| --- | --- | --- |
| Extreme wide / establishing | Whole location, subject small | Opening a scene, scale, landscapes |
| Wide shot | Full body plus surroundings | Action, blocking, dance |
| Medium shot | Waist up | Conversation, product demos, presenters |
| Medium close-up | Chest up | Talking to camera, emotional beats |
| Close-up | Face or one object | Reactions, product details, dialogue |
| Extreme close-up / macro | Eyes, texture, a drop of liquid | Food, cosmetics, materials |
| Over-the-shoulder | One person seen past another | Two-person dialogue |
| Top-down / overhead | Looking straight down | Cooking, flat lays, desks |

### Camera movements

| Term | What happens | Prompt wording |
| --- | --- | --- |
| Static / locked-off | Camera does not move | Fixed shot, camera static, position unchanged |
| Push in / dolly in | Camera moves toward subject | slow push in toward her face |
| Pull back / dolly out | Camera moves away, reveals space | pull back to reveal the empty stadium |
| Pan | Camera rotates left or right | pan right to follow the cyclist |
| Tilt | Camera rotates up or down | tilt up from the boots to the face |
| Tracking / follow | Camera travels with the subject | tracking shot alongside the runner |
| Orbit / arc | Camera circles the subject | slow 180-degree orbit around the bottle |
| Crane / pedestal | Camera rises or drops vertically | crane up over the rooftops |
| Handheld | Slight natural shake | handheld, documentary feel |
| FPV / drone | Fast flying perspective | FPV drone dives along the cliff edge |

```text
Shot 1 [0-4s]: extreme wide establishing shot of a lone lighthouse on a black rock at dusk, waves breaking, static camera. Hard cut.
Shot 2 [4-8s]: slow push in toward the lighthouse door as a keeper in a yellow oilskin coat steps out holding a lantern.
Shot 3 [8-12s]: medium close-up, handheld, the keeper in the yellow oilskin coat raises the lantern and squints out to sea.
Cold blue dusk light with a warm lantern glow on his face. No dialogue.
Sound: wind, heavy surf, a gull, the creak of the door.
```

## Multi-shot rules

Multi-shot is not a separate mode. It is written into the prompt. One clip is up to 30 seconds. There is no shot-count setting and no stated maximum. Example prompts go up to eight shots.

1. Number every shot with a timestamp and use one format throughout: `Shot 1 [0-3s]`, `Shot 1 (00:00-00:03)`, `Segment 1 [0-5s]`, or just `[00:00-00:03]`.
2. Keep each shot to 2–5 seconds. Timestamps run end to end with no gaps or overlaps, and add up to the duration you set.
3. Mark transitions. End a shot with `hard cut` or `dissolve`, or start the next with `seamlessly continue from the last frame of the previous segment`.
4. For a single take, write `One continuous shot` or `Generate single shot` on the first line.
5. Give every shot one main action and one camera instruction. Avoid high-frequency actions the model cannot control, such as shaking a head three times per second.
6. Repeat the subject's short description in each shot. Do not write "he" for 30 seconds. Pronouns across long prompts are where identity drifts.
7. Write one continuous sound line for the whole clip so the audio does not reset between shots.

At 2–5 seconds per shot, an 8-second clip holds four shots at most, and two or three is safer. If the output rushes or skips shots, raise the duration or remove a shot. When a reference video is attached, its length counts toward the 30-second total, so a 10-second reference leaves 20 seconds for the sequence.

```text
A teenage girl with a green backpack and two braids, on her first day at a new school.
Shot 1 [0-5s]: wide shot, she stands alone at the school gate in the morning, students streaming past her, static camera. Hard cut.
Shot 2 [5-10s]: medium shot inside a busy corridor, tracking alongside the girl with the green backpack as she checks a paper map. Hard cut.
Shot 3 [10-15s]: close-up of the girl with two braids as a classmate waves at her; she hesitates, then smiles and waves back. The classmate calls: "Hey, over here!"
Sound: school bell at the start, corridor chatter and lockers slamming. Soft morning light throughout.
```

### One take, eight expressions

A 30-second single take. Rapid whip pans between two actors, scripted lines, exaggerated comic acting. Dialogue in the original prompt is Mandarin. The pattern is: name the speaker, give the line, then `pan` to the other face with `no cut`.

```text
Shot 1 [0–30s]: close-up, eye level, continuous fast whip pans, one take with no cuts.
Left of frame: a director in a black streetwear vest and a professional headset, a large cinema camera at his lower left.
Right: a well-connected young idol with a polished comma-hair cut and a tailored suit.
Background: a busy film studio with a green screen, C-stands, cables and crew moving behind.
Soft LED key light from the right, saturated colors. Handheld one take.
The director, unbothered, glances at the idol and says: "The media's trashing you on purpose. Give me an expression."
Fast pan right to the idol, no cut: calm and confident, he explains: "For something like this, there are several possible emotions."
Pan left, no cut: the director tilts his head provocatively: "Paparazzi caught you on a late-night date."
Pan right: the idol instantly acts panic, with furrowed brows, darting eyes and a bitten lip.
Pan left: "The media cleared you. They say it was your sister!"
Pan right: his face freezes, then breaks into an exaggerated, almost deranged grin.
[The exchange continues through three more lines ("your sister told the press you were adopted", "you're actually the heir to a hundred-billion fortune", "your sister ran off with the money"), each answered by a whip pan to a new extreme expression.]
The frame finally freezes on his stunned, devastated face.
```

## Character consistency

Consistency comes from repeating the same signals every time: the same reference, the same words, the same keep line.

- **Lock a short description.** 15 to 25 words covering age, hair, one facial trait, and the outfit. Reuse it word for word in every prompt and every beat. Changing "navy coat" to "dark blue jacket" between clips is enough to change the coat.
- **Anchor with a reference image.** Text alone cannot pin down a face. Use the same portrait as Image 1 in every generation. A front-facing shot plus a three-quarter view usually works better than several near-identical selfies.
- **End with a keep line.**

```text
Keep her face, short silver bob, round glasses and olive linen jacket consistent with Image 1. Do not change her hairstyle or outfit.
```

- **Do not contradict the reference.** If Image 1 shows a brunette and the prompt says blonde, results become unstable. Describe what the reference shows. Use the prompt for what it does not: action, place, camera, sound.
- **API seed.** Reusing a `seed` reduces variation between otherwise identical requests.

## Audio syntax

Write the soundtrack as deliberately as the shot.

| Layer | How to write it | Example |
| --- | --- | --- |
| Dialogue | Speaker + speaking verb + colon + exact words in quotes. One line per speaker. | The barista leans in and whispers: "Last croissant. It's yours." Lip sync. |
| Voice reference | Cite the uploaded voice once. It applies to that character's lines. | Voice timbre references Audio 1. |
| Voiceover | Off-screen narration | Voiceover: "Every journey starts at a platform." |
| Ambience | The room or place, written as background | busy train station hall, distant announcements |
| Sound effects | Tie each one to a visible action | the suitcase wheels rattle over the tiles |
| Music | Leave unspecified, or describe instruments, dynamics, rhythm | slow lo-fi piano, mellow, no vocals |
| No speech / no music | Say it explicitly, or the model may add dialogue or music | No dialogue. No BGM, generate only ambient and action sounds. |

- Append `Lip sync.` to on-screen dialogue. Write `No dialogue` when nobody should speak.
- Name who speaks. With two people on screen, `The man in the grey suit says:` avoids the wrong mouth moving.
- Effects can be timed as their own sentence: `From the 8th second, a church bell rings.` Ambient sound is matched automatically when the action, material, or weather is clearly described.
- Keep each spoken line short: one or two sentences per speaker per shot. Long speeches are harder to fit and sync.
- Documented spoken examples use English and Mandarin. There is no published list of other spoken languages. A line in another language is worth testing: `she says in Spanish: "¿Dónde está la estación?"`
- If you want no sound at all, switch audio off in the settings. Do not only write "silent".

```text
A small bakery at dawn. An elderly baker with flour on his apron slides a tray of bread onto the counter. A young woman in a cycling jacket walks in. Over-the-shoulder shot from behind the baker. The young woman says cheerfully: "Smells like yesterday's promise." The baker laughs and replies: "Then you're right on time." Lip sync. Warm golden light, steam from the bread. Sound: door bell jingles as she enters, oven fan hum, soft street noise outside.
```

```text
Image 1 is the presenter, a woman in her 40s with curly dark hair and a mustard blazer. Voice timbre references Audio 1. She stands in a bright modern office, looks into the camera and says: "Here are three things nobody tells you about remote hiring." Lip sync. Medium close-up, static camera, soft key light from the front. Keep her face and blazer consistent with Image 1.
```

## Conventions in example prompts

Habits worth borrowing. They are not documented rules.

- Dialogue in curly braces, `{line}`, alongside the `X says: "line"` form.
- Inline sound effects in angle brackets at the moment they happen: `<a mechanical click>`.
- Bracketed section headers in long briefs: `【Video type】【Length】【Structure】【Lines】`.
- An explicit negative list at the end of long prompts.
- Segment syntax, `Segment 1 [0-5s]`, with `continue seamlessly from the last frame of the previous segment`.
- Editing prompts that open with `Edit the video:`, and extension prompts such as `Extend Video 1 by 15s`.

## Prompt templates

Swap in your own subject, product, and lines. Draft at 480p or 720p, then re-run the keeper at 1080p. Resolution and duration below are settings, not words to paste into the prompt.

### 1. Luxury product reveal

16:9, about 8 s.

```text
A faceted crystal perfume bottle with a gold cap stands on wet black marble in a dark studio. Camera starts on an extreme close-up of the cap and makes a slow 180-degree orbit as a thin beam of warm light sweeps across the glass, revealing the amber liquid inside. A single drop of water runs down the bottle. Low-key lighting, deep shadows, rich gold and black palette. Sound: low ambient synth pad, a soft glass chime as the light hits the bottle.
```

### 2. Vertical social hook

9:16, about 6 s. Put the hook in the first two seconds.

```text
A young man in a white hoodie stares at his laptop in a dim bedroom, then slams it shut, turns to the camera and says: "I fixed it with one line of code." Lip sync. Medium close-up, quick push in on the last words, handheld feel. Cool blue screen light, then warm desk lamp. Sound: keyboard clicks, laptop snap, his voice clear and close.
```

### 3. Six-shot short film

16:9, 30 s.

```text
An old fisherman with a white beard and a red knitted cap, alone in a wooden boat on a foggy lake.
Shot 1 [0-5s]: extreme wide shot, the boat drifts through thick fog at dawn, static camera. Dissolve.
Shot 2 [5-10s]: medium shot, the old fisherman in the red knitted cap hauls up his net, slow push in.
Shot 3 [10-15s]: medium close-up, the net comes up almost empty and the fisherman in the red cap sighs. Hard cut.
Shot 4 [15-20s]: close-up of the net as something glints inside it: a small brass key.
Shot 5 [20-25s]: close-up of his weathered hand picking up the key and turning it over. Hard cut.
Shot 6 [25-30s]: the fisherman in the red cap looks toward the shore, where a light turns on in a distant house; slow pull back to a wide shot.
No dialogue. Sound throughout: water lapping, oars creaking, distant loons; a soft single piano note when the key appears. Cold grey-blue fog with one warm light at the end.
Negative prompt list: no subtitles or watermarks, no extra characters.
```

### 4. E-commerce unboxing

Reference-to-video, one image, 1:1, about 10 s.

```text
Image 1 is the product, a pair of white running shoes with a mint green sole. Top-down shot of a clean light wood table. Two hands open a matte black box, fold back tissue paper and lift out the shoes from Image 1, turning them slowly to show the sole. Soft daylight, minimal shadows. Keep the shoe shape, colors and logo consistent with Image 1. Sound: cardboard sliding, tissue paper rustling, light upbeat acoustic guitar.
```

### 5. Corporate brand moment

16:9, about 15 s.

```text
A diverse team of five in a bright open-plan office gathers around a large screen showing a rising line chart.
Shot 1 [0-5s]: wide shot, slow dolly along the desks as people stand up and walk over.
Shot 2 [5-10s]: medium shot of a woman in a grey blazer pointing at the screen. The woman in the grey blazer says: "That's the week we shipped." Lip sync.
Shot 3 [10-15s]: close-up of colleagues smiling and one starting to applaud.
Clean, natural daylight, neutral color grade. Sound: office ambience, light applause, soft corporate piano.
```

### 6. Multilingual spokesperson

Reference-to-video, one image, 9:16, about 8 s. Generate the same prompt again with the line in English or Chinese to build a language set, keeping everything else identical. Check a non-English, non-Chinese line before relying on it.

```text
Image 1 is the spokesperson, a man in his 30s with short black hair, glasses and a dark green shirt. He stands in front of a softly lit bookshelf, looks into the camera and says in Spanish: "Nuestro nuevo curso empieza el lunes." Lip sync. Medium close-up, static camera, soft key light. Keep his face, glasses and shirt consistent with Image 1. Sound: quiet room tone, his voice clear and warm.
```

### 7. Fitness and action

9:16, about 8 s.

```text
A muscular woman with a high ponytail and a black sports top does explosive box jumps in a concrete gym. Low-angle medium shot, slight handheld, quick push in as she lands the third jump. Hard side light with sweat catching the light, high-contrast desaturated grade. Sound: heavy breathing, feet landing on the wooden box, a pounding electronic beat.
```

### 8. Food and beverage pour

3:4, about 6 s.

```text
Macro shot of cold brew coffee pouring over clear ice cubes in a tall glass, then a swirl of cream blooming through the dark coffee. Static camera, very shallow depth of field. Backlit by soft window light so the coffee glows amber. Slow, smooth motion. Sound: ice crackling, liquid pouring, a gentle clink as the glass settles.
```

## Weak vs strong prompts

| Mistake | Weak | Strong |
| --- | --- | --- |
| Adjectives instead of actions | A beautiful, cinematic, epic video of a girl in a magical forest, amazing quality, masterpiece. | A girl in a white wool coat walks between tall pine trees at dawn, stops and reaches toward a fox that steps out of the mist. Wide shot, slow tracking alongside her. Soft cold light through fog. Sound: crunching snow, a distant owl. |
| Too many events for the duration | (5 s) A man wakes up, makes coffee, drives to work, gives a presentation and celebrates with his team. | (5 s) A man in a grey T-shirt pours coffee into a mug in a sunny kitchen, takes a sip and glances at the clock. Medium shot, static camera. Sound: coffee pouring, a radio murmuring. |
| Contradictory camera | Static tripod shot with a fast orbit around the car while zooming in. | Slow 180-degree orbit around the red vintage car parked on a coastal road, ending on a close-up of the chrome badge. |
| Re-describing the first frame | (Image-to-video) A woman with long brown hair in a blue dress stands in a field of sunflowers under a blue sky. | (Image-to-video) She spins slowly, her dress flaring out, then laughs and looks back at the camera. Wind moves the sunflowers. Camera slowly pulls back. |
| Settings written as text | Ultra HD 4K 60fps 16:9 video of a city skyline at night, 10 seconds long. | Wide shot of a city skyline at night, slow pan right across lit towers, light traffic trails below, gentle city hum and distant sirens. |

| Problem | Fix |
| --- | --- |
| Pronouns drift in long prompts | Repeat the subject's short description in each beat |
| Dialogue goes to the wrong person | Name the speaker and their visual trait before the quote |
| References ignored | Use Image 1 / Video 1 / Audio 1 labels and give each a job |
| Logo or text on a product changes | Show the logo clearly in the reference and name it in the keep line |
| Output adds things you did not write | Be more specific, add it to the negative prompt list, or test with `prompt_extend` off via the API |
| Unwanted text, watermarks, or extra people | End with `Negative prompt list:` and name only what must not appear |
| Model adds speech or music you did not want | Write `No dialogue` and `No background music.` explicitly |

Quality words give the model nothing to animate. Verbs, camera, and light do. Plan about one action per 3–5 seconds. One movement per beat.

## Keyword cheat sheet

Mix one or two from each row. Do not paste the whole row.

| Category | Keywords |
| --- | --- |
| Shot size | extreme wide, wide, medium, medium close-up, close-up, extreme close-up, macro, over-the-shoulder, top-down, low angle, high angle, POV |
| Movement | fixed shot / camera static, slow push in, pull out, pan left/right, tilt up/down, tracking, orbit / arc, crane up, handheld follow, FPV drone, whip pan |
| Pace | slow, steady, gentle, quick, sudden, slow motion, real-time |
| Lens and focus | shallow depth of field, deep focus, rack focus, wide-angle, telephoto compression, bokeh |
| Lighting | golden hour, blue hour, overcast soft light, hard noon sun, window light, backlit, rim light, neon, candlelight, low-key, high-key |
| Color and grade | warm, cool, muted, high-contrast, desaturated, pastel, teal and orange, black and white, 35mm film grain |
| Style | documentary, commercial, cinematic drama, music video, stop-motion look, 3D animation, anime, watercolor illustration |
| Audio cues | says: / whispers: / shouts: "…", Lip sync., Voiceover: "…", No dialogue, No background music., room tone, ambience, footsteps, rain on glass, crowd chatter, lo-fi piano, orchestral swell |
| Structure | Shot 1 [0-3s], Shot 1 (00:00-00:03), Segment 1 [0-5s], hard cut, dissolve, seamlessly continue from the last frame of the previous segment, One continuous shot |
| Exclusions | Negative prompt list: no subtitles or watermarks, no extra characters, no costume changes |

### Reference syntax

| Label | Refers to | Typical job |
| --- | --- | --- |
| Image 1, Image 2 … (also `@Image1`) | Reference images in upload order | Character, product, outfit, location, style frame |
| Video 1, Video 2 … (also `@Video1`) | Reference video clips in upload order | Motion, camera movement, effects: follow the camera movement of @Video1 |
| Audio 1, Audio 2 … (also `@Audio1`) | Reference audio clips in upload order | Voice, music bed, sound signature |
| Voice timbre references Audio 1 | Voice-cloning line | Gives a character the voice in Audio 1 |
| Only reference the color tone and lighting of Image 2, not the characters | Partial-reference wording | Borrow one property of an asset |
| Keep … consistent with Image 1 | Keep line | Lock face, logo, materials, colors |

## Iteration

Change one thing at a time at low resolution.

1. Write the prompt with the formulas above and set the duration you actually need.
2. Draft at 480p. Composition, action, and timing are visible at low resolution.
3. Change one variable per regeneration: a camera word, a beat, the keep line. Note which change fixed what.
4. When the clip is right, re-run the same prompt and settings at 1080p.

On wan30.video, Wan 3.0 costs 2 credits per second at 480p, 4 at 720p, and 8 at 1080p. A 10-second draft at 480p costs 20 credits against 80 for the same clip at 1080p. Reference video seconds are billed at the same rate.

## FAQ

**What is the Wan 3.0 prompt formula?**
Start with Subject + Scene + Motion. The advanced formula adds aesthetic control, stylization, and sound. Job-specific formulas: Motion + Camera movement (image-to-video and first-last frame), Voice + Sound effects + Background music, @Reference + Action + Lines, Overall description + Shot number + Timestamp + Shot content, and Edit target + Edit action (API only).

**How long should a prompt be?**
No ideal word count. Up to 20,000 characters. One clear action per 3 to 5 seconds. A couple of sentences is enough for 5 seconds. A 30-second clip with several beats usually needs a short paragraph per beat.

**Does word order matter?**
Use this order: overall description, reference citations, timestamped shots, dialogue, sound and music, style and mood, then a negative prompt list. Every section is optional. Inside each shot, lead with subject and action.

**Can prompts be in Chinese?**
Yes. Chinese and English are both accepted. Documented spoken dialogue uses English and Mandarin. Test any other spoken language before relying on it.

**What is prompt_extend?**
An API parameter, on by default, that rewrites the prompt into a more detailed one before generation. It helps short prompts. If a precise multi-beat prompt keeps gaining details you did not ask for, turn it off through the API. The wan30.video editor leaves it on.

**Do negative prompts exist?**
No separate parameter. End the prompt with `Negative prompt list:` and name only what must not appear. Example: `Negative prompt list: no subtitles or watermarks, no extra characters.` Do not repeat the positive prompt.

**How do I refer to uploads?**
`Image 1`, `Image 2`, `Video 1`, `Audio 1`, in upload order. `@Image1`, `@Video1`, and `@Audio1` also work. Give each a job: `Image 1 is the main character`, `Voice timbre references Audio 1`. Limits: 10 images, 5 videos, 5 audio clips.

**Can one prompt make several shots?**
Yes, inside one clip of 2 to 30 seconds. Number each shot with a timestamp, use one format, keep each shot to 2 to 5 seconds, and run timestamps end to end with no gaps or overlaps. Repeat the character description in every shot.

**How do I keep a character consistent?**
Same character image as Image 1 every time, the same short description word for word, and a keep line such as `keep her face, hair and coat consistent with Image 1`. Through the API, reuse a seed.

**Should resolution or duration go in the prompt?**
No. 480P, 720P, 1080P, aspect ratio, and duration are settings. "4K" and "60 fps" do not change the output.

**How do I write a 30-second prompt?**
Split it into timestamped shots of 2 to 5 seconds (`Shot 1 [0-5s]`, `Shot 2 [5-10s]`, no gaps). One main action and a camera note per shot. Identical subject description in every shot. One continuous sound line under the whole clip.

**How do I write dialogue?**
Speaker, speaking verb, colon, line in quotes: `The woman in the apron says: "We open at nine."` One line per speaker. Append `Lip sync.` when the speaker is on screen. Add `Voice timbre references Audio 1` to clone a voice. If you want no speech, write `No dialogue`. Keep lines short.

**How do I stop added dialogue, music, or extra shots?**
`no dialogue in the whole video` and `no background music`. For one unbroken shot, `one continuous take`. To drop sound entirely, switch audio off in the settings.

**Why did the video ignore part of the prompt?**
Usually too much action for the duration, or two instructions conflict, such as a static camera and an orbit. Cut to one action per few seconds, remove contradictions, and check that references agree with the text. Change one thing per regeneration.
