/* A Thai address the shop typed, one value per field (src/data/address.js): the province, district and subdistrict must be
   ones that exist inside each other, the postcode is any five digits (some places use a neighbour's). */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ADDRESS_MAX, ADDRESS_NEED, PROVINCES, cleanAddress, districtsOf, subdistrictsOf } from '../../src/data/address.js';
import { personName } from './http.js';

let places = null;
const placesNow = () => (places ??= JSON.parse(readFileSync(new URL('../../src/data/thai-places.json', import.meta.url), 'utf8')));

const known = (a) => PROVINCES.includes(a.province) && districtsOf(placesNow(), a).includes(a.district)
  && subdistrictsOf(placesNow(), a).some((x) => x.name === a.subdistrict);

/** every field as typed → cleaned, '' as null; an address with a needed field missing or a place that does not exist is refused */
export const AddressIn = z.object(Object.fromEntries(Object.entries(ADDRESS_MAX).map(([k, max]) => [k, personName(max).nullish()])))
  .transform((a, ctx) => {
    const v = cleanAddress(a);
    const no = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    for (const k of ADDRESS_NEED) if (!v[k]) no(k, 'address_missing');
    if (v.postcode && !/^[1-9]\d{4}$/.test(v.postcode)) no('postcode', 'bad_postcode');
    if (v.province && v.district && v.subdistrict && !known(v)) no('subdistrict', 'bad_place');
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x || null]));
  });
