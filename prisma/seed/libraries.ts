// Public places for in-person independent sessions: Fairfax County Public Library branches.
// Source: fairfaxcounty.gov/library/branches/branch-locations-and-hours (read 2026-11-30).
// Left out: Culmore (closed), the Virginia Room (local-history room inside City of Fairfax Regional).
// Kingstowne Regional is listed but marked inactive: the county's building table said the old library
// closed Feb 14, 2026 and the new one is "opening soon". Turn it on once it's confirmed open.

export type LibrarySeed = {
  name: string;
  address: string;
  city: string;
  zip: string;
  lat: number;
  lng: number;
  active?: boolean;
};

export const FAIRFAX_LIBRARIES: LibrarySeed[] = [
  { name: "Oakton Library", address: "10304 Lynnhaven Place", city: "Oakton", zip: "22124", lat: 38.8839576, lng: -77.3025467 },
  { name: "Patrick Henry Library", address: "262 Cedar Lane, Unit C", city: "Vienna", zip: "22180", lat: 38.8871875, lng: -77.2439375 },
  { name: "Dolley Madison Library", address: "1244 Oak Ridge Avenue", city: "McLean", zip: "22101", lat: 38.939921847867, lng: -77.184598445892 },
  { name: "Burke Centre Library", address: "5935 Freds Oak Road", city: "Burke", zip: "22015", lat: 38.7874673, lng: -77.3171854 },
  { name: "Centreville Regional Library", address: "14200 St. Germain Drive", city: "Centreville", zip: "20121", lat: 38.8374855, lng: -77.4408766 },
  { name: "Chantilly Regional Library", address: "4000 Stringfellow Road", city: "Chantilly", zip: "20151", lat: 38.8826348, lng: -77.4081927 },
  { name: "City of Fairfax Regional Library", address: "10360 North Street", city: "Fairfax", zip: "22030", lat: 38.8468094, lng: -77.3040255 },
  { name: "George Mason Regional Library", address: "7001 Little River Turnpike", city: "Annandale", zip: "22003", lat: 38.8274251, lng: -77.1862695 },
  { name: "Great Falls Library", address: "9830 Georgetown Pike", city: "Great Falls", zip: "22066", lat: 38.9982668, lng: -77.2869304 },
  { name: "Herndon Fortnightly Library", address: "768 Center Street", city: "Herndon", zip: "20170", lat: 38.9718487, lng: -77.387075 },
  { name: "John Marshall Library", address: "6209 Rose Hill Drive", city: "Alexandria", zip: "22310", lat: 38.7828424, lng: -77.1188092 },
  { name: "Kings Park Library", address: "9000 Burke Lake Road", city: "Burke", zip: "22015", lat: 38.8074812, lng: -77.2565112 },
  { name: "Kingstowne Regional Library", address: "7130 Silver Lake Boulevard", city: "Kingstowne", zip: "22315", lat: 38.763716, lng: -77.155444, active: false },
  { name: "Lorton Library", address: "9520 Richmond Highway", city: "Lorton", zip: "22079", lat: 38.6985878, lng: -77.2136604 },
  { name: "Martha Washington Library", address: "6614 Fort Hunt Road", city: "Alexandria", zip: "22307", lat: 38.7730454, lng: -77.0629649 },
  { name: "Pohick Regional Library", address: "6450 Sydenstricker Road", city: "Burke", zip: "22015", lat: 38.7749268, lng: -77.2680915 },
  { name: "Reston Regional Library", address: "11925 Bowman Towne Drive", city: "Reston", zip: "20190", lat: 38.961687, lng: -77.358419 },
  { name: "Richard Byrd Library", address: "7250 Commerce Street", city: "Springfield", zip: "22150", lat: 38.7795851, lng: -77.1921295 },
  { name: "Sherwood Regional Library", address: "2501 Sherwood Hall Lane", city: "Alexandria", zip: "22306", lat: 38.7434755, lng: -77.0749236 },
  { name: "Thomas Jefferson Library", address: "7415 Arlington Boulevard", city: "Falls Church", zip: "22042", lat: 38.8654691, lng: -77.2016916 },
  { name: "Tysons-Pimmit Regional Library", address: "7584 Leesburg Pike", city: "Falls Church", zip: "22043", lat: 38.906871, lng: -77.2064149 },
];
