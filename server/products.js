// The six items in the Giftproof storefront. Images are free Pexels photos, cropped to one garment.
// Sources and licence are listed in the README.
export const PRICE_CAD = 89;

export const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

// General men's body measurement guide, chest in cm, from the UNIQLO Canada men's size chart:
// https://www.uniqlo.com/ca/en/size/dimension_men.html
export const SIZE_CHART = {
  source: "UNIQLO Canada men's size chart",
  sourceUrl: "https://www.uniqlo.com/ca/en/size/dimension_men.html",
  rows: [
    { size: "XS", chestCm: "80-88" },
    { size: "S", chestCm: "88-96" },
    { size: "M", chestCm: "96-104" },
    { size: "L", chestCm: "104-112" },
    { size: "XL", chestCm: "112-120" },
    { size: "XXL", chestCm: "120-128" },
  ],
};

export const PRODUCTS = [
  { id: "harbour-wool-coat", name: "Harbour Wool Coat", kind: "Wool overcoat", title: "Grey wool overcoat", colour: "Grey" },
  { id: "merino-crewneck", name: "Merino Crewneck", kind: "Knit sweater", title: "Red crewneck knit sweater", colour: "Red" },
  { id: "linen-overshirt", name: "White Oxford Shirt", kind: "Cotton button-up shirt", title: "White button-up shirt", colour: "White" },
  { id: "cedar-hoodie", name: "Sage Hoodie", kind: "Pullover hoodie", title: "Light sage green pullover hoodie", colour: "Sage green" },
  { id: "oxford-shirt", name: "Grey Check Shirt", kind: "Checked button-up shirt", title: "Grey checked button-up shirt", colour: "Grey" },
  { id: "quilted-vest", name: "Rose Hoodie", kind: "Pullover hoodie", title: "Dusty pink pullover hoodie", colour: "Dusty pink" },
].map((p) => ({ ...p, price: PRICE_CAD, image: `/garments/${p.id}.jpg` }));

export function productById(id) {
  return PRODUCTS.find((p) => p.id === id) || null;
}
