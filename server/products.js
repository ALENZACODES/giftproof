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
  { id: "harbour-trench-coat", name: "Harbour Trench Coat", kind: "Belted trench coat", title: "Tan belted trench coat", colour: "Tan" },
  { id: "merino-crewneck", name: "Merino Crewneck", kind: "Knit sweater", title: "Red crewneck knit sweater", colour: "Red" },
  { id: "white-t-shirt", name: "White T-shirt", kind: "Cotton t-shirt", title: "White t-shirt", colour: "White" },
  { id: "sage-hoodie", name: "Sage Hoodie", kind: "Pullover hoodie", title: "Light sage green pullover hoodie", colour: "Sage green" },
  { id: "grey-check-shirt", name: "Navy Check Shirt", kind: "Checked button-up shirt", title: "Navy and white checked button-up shirt", colour: "Navy" },
  { id: "rose-t-shirt", name: "Rose T-shirt", kind: "Cotton t-shirt", title: "Dusty pink t-shirt", colour: "Dusty pink" },
].map((p) => ({ ...p, price: PRICE_CAD, image: `/garments/${p.id}.jpg` }));

export function productById(id) {
  return PRODUCTS.find((p) => p.id === id) || null;
}
