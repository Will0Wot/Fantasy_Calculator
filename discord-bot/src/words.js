// The words team sign-in codes are made of (accounts.js, codes.mjs): three of these, like "rocket-maple-tiger".
// 512 friendly words, three to seven letters, so a code is one of 512^3 (about 134 million) and easy to type.
const RAW = `
ant bat bear bee bison boar buck bull camel cat cobra colt crab crane crow deer dingo dodo dog dove duck eagle eel
elk emu falcon ferret finch fox frog gecko goat goose gopher heron horse hound ibis jaguar koala lark lemur lion llama
lynx magpie mole moose moth mouse mule newt otter owl panda parrot pelican penguin puma quail rabbit raven robin
salmon seal shark sheep sloth snail squid stork swan tiger toad trout turkey turtle walrus whale wolf wombat yak zebra
apple bagel banana bean berry biscuit bread butter cake candy carrot cashew cheese cherry chili cocoa cookie corn
cream curry donut fig fudge garlic grape gravy honey jam kiwi lemon lime mango maple melon mint muffin noodle olive
onion orange pancake papaya peach peanut pear pepper pickle pie pizza plum popcorn potato pretzel pumpkin radish
raisin rice salad salsa sesame soup spinach sugar sushi taco toast tomato tofu waffle walnut yogurt
acorn amber aspen bamboo basin bay beach birch bloom breeze brook canyon cave cedar cliff cloud clover comet coral
creek crystal daisy delta desert dew dune echo ember fern field flame flower fog forest frost galaxy garden geyser
glacier grove gust harbor hill ice iris island ivy jungle lagoon lake lava leaf lily lotus marsh meadow mesa mist
moon moss nebula oak oasis ocean orbit palm peak pebble pine planet pond prairie rain rainbow reef ridge river rock
rose sand sea shell shore sky snow spring spruce star stone storm stream sun sunset thunder tide tulip valley vine
volcano wave willow wind
azure blue bronze cobalt copper crimson cyan gold green indigo ivory jade lilac magenta maroon navy ochre onyx pearl
pink purple ruby rust scarlet silver slate teal topaz violet yellow
anchor arcade arrow atlas badge banjo barrel beacon bell blimp boat bolt boot bridge bucket buckle button cabin
cactus camera candle canoe castle chalk chime clock compass crown cube dart diamond drum engine fiddle flag flute
gadget gem glove guitar hammer helmet jacket jet kayak kettle key kite ladder lamp lantern laser lasso lever magnet
marble mask medal mirror mitten nickel paddle pixel pocket pogo prism puzzle quilt radar radio raft robot rocket
saddle sail scooter shield ship skate sled spoon sprout stamp ticket token torch tower tractor train trophy tuba
tunnel turbo violin wagon wand whistle
assist bench block bounce buzzer center champ coach court dribble dunk fast forward guard hoop hustle jumper layup
lob net pass pivot playoff point post rebound rim rookie screen shot slam steal swish tipoff triple varsity
agile brave bright bouncy breezy calm cheery clever cosmic cozy crisp daring dizzy eager epic fancy fluffy fuzzy
gentle giant glad glossy golden grand happy humble jolly jumbo keen kind lively lucky magic mellow merry mighty
neat nimble noble plucky polite proud quick quiet rapid rosy royal rustic shiny silly sleek snappy snowy sparkly
speedy spicy sporty steady sunny super swift tidy tiny vivid wacky wild windy witty zesty zippy
acrobat aurora avocado balloon beetle blossom buffalo bunny cabbage canary cheetah cinder citrus condor cricket
cupcake dolphin dragon drizzle feather firefly gazelle ginger gizmo gravel hazel hippo husky iguana jelly kernel
ketchup lobster mammoth meteor mocha monkey nugget nutmeg octopus orchid oyster pigeon piano plaza poppy puffin
quartz rhino riddle saffron sparrow squash taffy thistle tornado trumpet tundra unicorn vanilla velvet voyage yeti
zephyr
`;

export const WORDS = [...new Set(RAW.trim().split(/\s+/))].filter((w) => /^[a-z]{3,7}$/.test(w)).slice(0, 512);

export function makeCode(random = (n) => crypto.getRandomValues(new Uint32Array(n))) {   // three words, chosen fairly
  const out = [];
  while (out.length < 3) {
    const [r] = random(1);
    if (r < Math.floor(2 ** 32 / WORDS.length) * WORDS.length) out.push(WORDS[r % WORDS.length]);   // no modulo bias
  }
  return out.join("-");
}

export const normCode = (s) => String(s || "").toLowerCase().replace(/[^a-z]+/g, " ").trim().split(" ").filter(Boolean).join("-");
