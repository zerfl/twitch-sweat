import { sql, type Kysely } from 'kysely';

type Wording = [keyword: string, name: string, description: string];

// The catalogue as it stood in the code when Styles moved into the database.
const IN_USE: Wording[] = [
	[
		'oil',
		'oil painting',
		'Emphasizing rich, textured brush strokes and dramatic lighting, invoking the feel of traditional oil painting.',
	],
	[
		'watercolor',
		'watercolor',
		'Soft, fluid backgrounds with gentle transitions and delicate washes, creating an ethereal and dreamy atmosphere. Subtle textures emphasize organic imperfections.',
	],
	[
		'pixel',
		'pixel art',
		'Blocky and crisp with sharp lines and vibrant colors, evoking a retro, 16-bit pixel art style.',
	],
	[
		'glitch',
		'glitch art illustration',
		'Vibrant neon colors with jagged distortions and digital artifacts, creating a chaotic and futuristic atmosphere.',
	],
	[
		'neon',
		'Neon graffiti mural',
		'A glowing neon graffiti mural painted on a dark, gritty brick wall. Intense, fluorescent colors pop against the rough, textured urban surface. The style features spray paint drips, glowing outlines, and a high-contrast street art aesthetic that looks like it is illuminated by blacklight.',
	],
	[
		'byzantine',
		'Byzantine art illustration',
		'Flat, gilded backgrounds and highly stylized, geometric forms evoke the opulence and sacred symbolism of Byzantine art. Intricate patterns and jewel-like color contrasts add richness and reverence to the scene.',
	],
	[
		'expressionism',
		'expressionism drawing',
		'Exaggerated lines and intense colors that convey heightened emotions and subjective experience.',
	],
	[
		'charcoal',
		'charcoal drawing',
		'Monochromatic shading with rough, textured lines, emphasizing stark contrasts and sketch-like detail. The main subject stands out in vivid color against the black and white environment.',
	],
	[
		'pastel_illustration',
		'Delicate pastel illustration',
		'A delicate and soft illustration style inspired by nostalgic Japanese aesthetics. This style features minimalist lines, subtle gradients, and pastel-like tones, evoking a calm, approachable atmosphere. The artwork avoids anime tropes and emphasizes unique, playful elements, such as distinct features like blue skin, while retaining a cozy and charming aesthetic.',
	],
	[
		'anime80s',
		'1980s Anime Style',
		'A high-quality single snapshot of a 1980s anime frame. Vibrant colors, cel shading, and nostalgic aesthetics. Soft, fluid lines and expressive character designs with a classic, hand-drawn broadcast feel.',
	],
	[
		'anime90s',
		'90s Sci-Fi Anime Style',
		'A single cinematic snapshot of a 90s sci-fi anime frame. Sleek, angular character designs with thin, precise linework. A distinct broadcast aesthetic with slender proportions, cool color tones, and a slightly psychological atmosphere.',
	],
	[
		'fauvism',
		'fauvism painting',
		'Bold, vibrant colors with expressive brushstrokes, emphasizing abstraction and emotional intensity.',
	],
	[
		'flat',
		'flat design illustration',
		'Simplified shapes and bold colors, creating a clean and modern flat design aesthetic.',
	],
	[
		'sketch',
		'sketch art',
		'Loose, rough lines with an emphasis on expressive, hand-drawn quality and organic textures.',
	],
	[
		'popart',
		'Pop Art Comic',
		'A 1960s comic-book pop-art style with bold black contour lines, flat saturated primary colors, and dense halftone dot shading. Facial features are expressive, stylized, and slightly exaggerated, capturing a dramatic mid-panel moment. The composition is clean and graphic with strong pop-art energy and vintage print charm. The artwork must be full-bleed — no borders.',
	],
	[
		'vinyl',
		'Vinyl Record Cover',
		'An album cover presented as a physical vinyl record sleeve zoomed in close-up, showing the entire square front cover without cropping. The design features bold, striking imagery suitable for a music album. The composition mimics professional product photography with realistic lighting, shadows, and surface textures like cardboard grain and delicate wear. The artwork must be full-bleed — no borders.',
	],
	[
		'romanticism',
		'Romanticism landscape painting',
		"Sweeping, emotional landscapes with bold, atmospheric effects. Romanticism emphasizes the sublime, portraying nature's grandeur and humanity's smallness. Dynamic skies, rugged mountains, and turbulent seas dominate, using rich, textured brushstrokes to create epic, evocative scenery.",
	],
	[
		'art_nouveau',
		'Art Nouveau stained glass',
		'Elegant compositions with sweeping organic curves and flowing natural forms. Rich jewel tones blend with delicate patterns inspired by botanical motifs. Ornate decorative elements and graceful linework create an atmosphere of refined beauty and sophisticated grandeur.',
	],
	[
		'fresco',
		'Classical fresco painting',
		'A pristine, freshly painted classical fresco. Vibrant mineral pigments applied to clean lime plaster create a luminous, matte finish. The colors are bright and distinct, featuring rich blues, reds, and golds, capturing the breathtaking grandeur of a masterpiece in its original, unweathered state.',
	],
	[
		'art_deco',
		'Art Deco illustration',
		'Geometric shapes and streamlined forms with metallic gold and silver accents. Symmetrical compositions featuring stepped forms and sunburst patterns create a sense of luxury and modern sophistication.',
	],
	['ukiyoe', 'Ukiyo-e woodblock print', 'Ukiyo-e woodblock print'],
	[
		'vaporwave',
		'Vaporwave illustration',
		'Surreal compositions with bold gradients and glowing neon elements. Retro-futuristic elements blend with geometric patterns in saturated purple and teal tones.',
	],
	[
		'risograph',
		'Risograph print',
		'Two-tone compositions with slight misalignment and textural grain. Vibrant spot colors overlap to create unexpected combinations with a distinctive printed quality.',
	],
	[
		'gouache',
		'Gouache painting',
		'Matte, opaque colors with smooth transitions and precise edges. Rich pigments blend seamlessly while maintaining crisp details and bold graphic qualities.',
	],
	[
		'tvad90s',
		'90s TV Ad',
		'A vibrant, high-energy 1990s television commercial screenshot. Saturated colors, slightly soft VHS definition, and dynamic camera angles. The scene radiates enthusiastic, cheesy marketing energy with a classic broadcast aesthetic.',
	],
	[
		'acrylic',
		'Acrylic painting',
		'Vivid, textured surfaces with bold brushstrokes and vibrant colors. Thick impasto layers create dynamic textures and expressive mark-making.',
	],
];

// Styles the old bot dropped, with the last wording its history holds. Its oldest ones were whole prompt templates,
// not a wording a Revision can hold, and get a row from the Sweatlings that carry them instead.
const DROPPED: Wording[] = [
	[
		'takahashi',
		'Bold lines drawing with vivid colors',
		'Exaggerated expressions, bold lines, and vivid colors evoking the playful and dynamic style of 1980s anime.',
	],
	[
		'sadamoto',
		'Detailed line work drawing',
		'Detailed line work, subdued color palettes, and melancholic atmospheres, reflecting a moody and introspective style.',
	],
	[
		'baroque',
		'Baroque oil painting',
		'Dramatic compositions with rich, textured brushstrokes and dynamic lighting, emphasizing grandeur and emotional intensity. Elaborate details and strong contrasts between light and shadow evoke the opulence and theatricality of Baroque art, perfect for epic, storytelling scenes.',
	],
	[
		'pointillism',
		'Pointillism painting',
		'Vibrant scenes composed entirely of small, distinct dots of pure color, creating luminous optical effects and shimmering atmospheric light through careful dot placement.',
	],
	[
		'vintagemanga',
		'manga illustration',
		'1980s manga style with grainy textures and subtle color gradations, capturing a nostalgic, cell-shaded look.',
	],
	[
		'minimalistpixel',
		'minimalist pixel art',
		'Clean, geometric shapes with minimal color palettes, emphasizing simplicity in a pixel art style.',
	],
	[
		'japanese_illustration',
		'japanese illustration',
		'Japanese illustration style inspired by nostalgic, gentle aesthetics. Soft and smooth, minimalist lines and subtle gradients create a calm, approachable atmosphere. Pastel-like tones.',
	],
	['anime', '90s anime illustration', 'Include subtitles using the banner text, aka the subtitles read...'],
];

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable('styles')
		.addColumn('keyword', 'text', (c) => c.primaryKey())
		// Null while new Generations can be given the Style.
		.addColumn('retired_at', 'timestamptz')
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.execute();

	await db.schema
		.createTable('style_revisions')
		.addColumn('id', 'bigint', (c) => c.generatedAlwaysAsIdentity().primaryKey())
		.addColumn('style_keyword', 'text', (c) => c.notNull().references('styles.keyword'))
		// The highest number of a Style is the wording new Generations use.
		.addColumn('number', 'integer', (c) => c.notNull())
		.addColumn('name', 'text', (c) => c.notNull())
		.addColumn('description', 'text', (c) => c.notNull())
		.addColumn('created_at', 'timestamptz', (c) => c.notNull())
		.addUniqueConstraint('style_revisions_number_key', ['style_keyword', 'number'])
		.execute();

	// ADR 0002: a wording is never edited in place, also not by hand.
	await sql`
		create function refuse_style_revision_change() returns trigger language plpgsql as $$
		begin
			raise exception 'a Style Revision is never changed: insert a new one with the next number';
		end $$
	`.execute(db);
	await sql`
		create trigger style_revisions_immutable before update on style_revisions
		for each row execute function refuse_style_revision_change()
	`.execute(db);

	const add = async (wordings: Wording[], retired: boolean) => {
		for (const [keyword, name, description] of wordings) {
			await sql`
				insert into styles (keyword, retired_at, created_at)
				values (${keyword}, ${retired ? sql`now()` : null}, now())
			`.execute(db);
			await sql`
				insert into style_revisions (style_keyword, number, name, description, created_at)
				values (${keyword}, 1, ${name}, ${description}, now())
			`.execute(db);
		}
	};
	await add(IN_USE, false);
	await add(DROPPED, true);

	// Every other keyword a Sweatling carries: retired, with no wording to bring it back with.
	await sql`
		insert into styles (keyword, retired_at, created_at)
		select distinct lower(style), now(), now() from generations where style is not null
		on conflict (keyword) do nothing
	`.execute(db);

	// The wording a Generation was made with; null for imported ones and those from before Revisions.
	await db.schema
		.alterTable('generations')
		.addColumn('style_revision_id', 'bigint', (c) => c.references('style_revisions.id'))
		.execute();
}
