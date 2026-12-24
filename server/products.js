// The six items in the Giftproof storefront. Images are flat renders drawn for this project.
export const PRICE_CAD = 89;

export const SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

export const PRODUCTS = [
  { id: "harbour-wool-coat", name: "Harbour Wool Coat", kind: "Wool overcoat", title: "Navy wool overcoat", colour: "Navy" },
  { id: "merino-crewneck", name: "Merino Crewneck", kind: "Merino sweater", title: "Red merino crewneck sweater", colour: "Red" },
  { id: "linen-overshirt", name: "Linen Overshirt", kind: "Linen shirt jacket", title: "Off-white linen overshirt", colour: "Off-white" },
  { id: "cedar-hoodie", name: "Cedar Hoodie", kind: "Cotton hoodie", title: "Brown pullover hoodie", colour: "Cedar brown" },
  { id: "oxford-shirt", name: "Oxford Shirt", kind: "Cotton oxford shirt", title: "Light blue oxford shirt", colour: "Light blue" },
  { id: "quilted-vest", name: "Quilted Vest", kind: "Quilted vest", title: "Olive green quilted vest", colour: "Olive" },
].map((p) => ({ ...p, price: PRICE_CAD, image: `/garments/${p.id}.jpg` }));

export function productById(id) {
  return PRODUCTS.find((p) => p.id === id) || null;
}
