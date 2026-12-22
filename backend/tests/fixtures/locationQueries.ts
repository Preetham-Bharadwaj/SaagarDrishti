/**
 * Questions that name a coastal place, and where each should land.
 *
 * The positions are looked-up ones for the towns, rounded, used to check the
 * answer and never to produce it. `km` is how far off is still that place.
 */
export interface LocationQuery {
  text: string;
  /** Null: must not be answered with a place. */
  at: readonly [latitude: number, longitude: number] | null;
  state?: string;
  km?: number;
  /** What must come back instead of a place. */
  kind?: 'ambiguous' | 'unknown' | 'region' | 'inland';
}

const place = (
  state: string,
  list: ReadonlyArray<readonly [name: string, lat: number, lon: number, km?: number]>,
): LocationQuery[] =>
  list.map(([name, lat, lon, km]) => ({
    text: `How are the waves near ${name}?`,
    at: [lat, lon] as const,
    state,
    ...(km ? { km } : {}),
  }));

/** Every place named in the specification, by state and territory. */
export const NAMED_PLACES: LocationQuery[] = [
  ...place('Gujarat', [
    ['Jakhau', 23.22, 68.72],
    ['Okha', 22.47, 69.07],
    ['Porbandar', 21.64, 69.61],
    ['Veraval', 20.91, 70.36],
    ['Mangrol', 21.12, 70.12],
    ['Dwarka', 22.24, 68.97],
    ['Mandvi', 22.83, 69.35],
  ]),
  ...place('Maharashtra', [
    ['Mumbai', 18.94, 72.83],
    ['Sassoon Dock', 18.91, 72.83],
    ['Versova', 19.13, 72.81],
    ['Ratnagiri', 16.99, 73.31],
    ['Malvan', 16.06, 73.47],
    ['Vengurla', 15.86, 73.63],
    ['Mirkarwada', 16.99, 73.29],
  ]),
  ...place('Goa', [
    ['Vasco da Gama', 15.4, 73.81],
    ['Malim', 15.51, 73.83],
    ['Cutbona', 15.16, 73.95],
    ['Chapora', 15.61, 73.74],
    ['Betul', 15.14, 73.96],
  ]),
  ...place('Karnataka', [
    ['Mangaluru', 12.91, 74.83],
    ['New Mangalore Port', 12.93, 74.81],
    ['Malpe', 13.35, 74.7],
    ['Gangolli', 13.65, 74.67],
    ['Kundapura', 13.63, 74.69],
    ['Bhatkal', 13.98, 74.55],
    ['Honnavar', 14.28, 74.44],
    ['Karwar', 14.81, 74.13],
    ['Tadri', 14.52, 74.36],
    ['Ullal', 12.81, 74.85],
  ]),
  ...place('Kerala', [
    ['Kochi', 9.96, 76.27],
    ['Cochin', 9.96, 76.27],
    ['Beypore', 11.17, 75.81],
    ['Kozhikode', 11.25, 75.78],
    ['Ponnani', 10.77, 75.92],
    ['Munambam', 10.18, 76.18],
    ['Neendakara', 8.94, 76.54],
    ['Vizhinjam', 8.38, 76.99],
    ['Kannur', 11.87, 75.37],
    ['Alappuzha', 9.49, 76.33],
    ['Kollam', 8.88, 76.59],
  ]),
  ...place('Tamil Nadu', [
    ['Chennai', 13.09, 80.28],
    ['Kasimedu', 13.12, 80.3],
    ['Ennore', 13.22, 80.32],
    ['Cuddalore', 11.75, 79.77],
    ['Nagapattinam', 10.77, 79.84],
    ['Rameswaram', 9.28, 79.31],
    ['Pamban', 9.28, 79.21],
    ['Mandapam', 9.28, 79.12],
    ['Dhanushkodi', 9.18, 79.42],
    ['Thoothukudi', 8.76, 78.14],
    ['Kanyakumari', 8.08, 77.54],
    ['Colachel', 8.17, 77.25],
  ]),
  ...place('Andhra Pradesh', [
    ['Visakhapatnam', 17.69, 83.28],
    ['Kakinada', 16.96, 82.24],
    ['Machilipatnam', 16.18, 81.14],
    ['Nizampatnam', 15.9, 80.67],
    ['Krishnapatnam', 14.28, 80.12],
    ['Bheemunipatnam', 17.89, 83.45],
  ]),
  ...place('Odisha', [
    ['Paradip', 20.27, 86.67],
    ['Gopalpur', 19.26, 84.91],
    ['Dhamra', 20.8, 86.9],
    ['Chandipur, Odisha', 21.45, 87.02],
    ['Puri', 19.81, 85.83],
    ['Balasore', 21.49, 86.93],
  ]),
  ...place('West Bengal', [
    ['Digha', 21.63, 87.51],
    ['Haldia', 22.04, 88.08],
    ['Diamond Harbour', 22.19, 88.19],
    ['Kakdwip', 21.88, 88.18],
    ['Fraserganj', 21.58, 88.25],
    ['Sagar Island', 21.73, 88.1],
  ]),
  ...place('Lakshadweep', [
    ['Kavaratti', 10.57, 72.64],
    ['Agatti', 10.85, 72.19],
    ['Minicoy', 8.28, 73.05],
    ['Andrott', 10.81, 73.68],
  ]),
  ...place('Andaman and Nicobar', [
    ['Port Blair', 11.67, 92.74],
    ['Sri Vijaya Puram', 11.67, 92.74],
    ['Havelock Island', 12.0, 92.98],
    ['Swaraj Dweep', 12.0, 92.98],
    ['Car Nicobar', 9.17, 92.79],
    ['Campbell Bay', 7.0, 93.92],
  ]),
  ...place('Puducherry', [
    ['Puducherry', 11.93, 79.83],
    ['Karaikal', 10.92, 79.84],
    ['Mahe', 11.7, 75.54],
    ['Yanam', 16.73, 82.21],
  ]),
  ...place('Dadra and Nagar Haveli and Daman and Diu', [
    ['Daman', 20.41, 72.83],
    ['Diu', 20.71, 70.98],
  ]),
];

/** Former names, everyday names and the way they are often typed. */
export const SPELLINGS: LocationQuery[] = (
  [
    ['Mangalore', 12.91, 74.83],
    ['Manglore', 12.91, 74.83],
    ['Mangluru', 12.91, 74.83],
    ['mangaluru port', 12.93, 74.81],
    ['Calicut', 11.25, 75.78],
    ['Vizag', 17.69, 83.28],
    ['Vishakapatnam', 17.69, 83.28],
    ['Tuticorin', 8.76, 78.14],
    ['Pondicherry', 11.93, 79.83],
    ['Bombay', 18.94, 72.83],
    ['Madras', 13.09, 80.28],
    ['Rameshwaram', 9.28, 79.31],
    ['rameswaram', 9.28, 79.31],
    ['Danushkodi', 9.18, 79.42],
    ['Cannanore', 11.87, 75.37],
    ['Alleppey', 9.49, 76.33],
    ['Quilon', 8.88, 76.59],
    ['Trivandrum', 8.49, 76.95],
    ['Masulipatnam', 16.18, 81.14],
    ['Negapatam', 10.77, 79.84],
    ['Coondapur', 13.63, 74.69],
    ['Bhimili', 17.89, 83.45],
  ] as const
).map(([name, lat, lon]) => ({ text: `is the sea rough near ${name} today`, at: [lat, lon] }));

/** Regional scripts, and one language written in another's letters. */
export const REGIONAL: LocationQuery[] = (
  [
    ['Mangalore alli ivattu fishing hogbahuda?', 12.91, 74.83],
    ['Malpe hatra fish sigutta?', 13.35, 74.7],
    ['ಮಲ್ಪೆ ಹತ್ತಿರ ಮೀನುಗಾರಿಕೆಗೆ ಹೋಗಬಹುದಾ?', 13.35, 74.7],
    ['Chennai la fishing pogalama?', 13.09, 80.28],
    ['Rameswaram pakkathula sea eppadi irukku?', 9.28, 79.31],
    ['Kochi il innu fishing pokamo?', 9.96, 76.27],
    ['Vizag daggara waves ela unnayi?', 17.69, 83.28],
    ['Aaj Veraval se fishing ja sakte hain?', 20.91, 70.36],
    ['Jakhau ke paas border kitna door hai?', 23.22, 68.72],
    ['ಉಳ್ಳಾಲದಲ್ಲಿ ಅಲೆಗಳು ಹೇಗಿವೆ?', 12.81, 74.85],
    ['ಕುಂದಾಪುರ ಹತ್ತಿರ ಸಮುದ್ರ ಹೇಗಿದೆ?', 13.63, 74.69],
    ['ಭಟ್ಕಳದಲ್ಲಿ ಗಾಳಿ ಹೇಗಿದೆ?', 13.98, 74.55],
    ['தனுஷ்கோடியில் அலை எப்படி?', 9.18, 79.42],
    ['தூத்துக்குடியில் காற்று எப்படி?', 8.76, 78.14],
    ['கடலூர் அருகே அலை எப்படி?', 11.75, 79.77],
    ['കോഴിക്കോട് കടൽ എങ്ങനെയുണ്ട്?', 11.25, 75.78],
    ['കണ്ണൂരിൽ തിര എങ്ങനെ?', 11.87, 75.37],
    ['ആലപ്പുഴയിൽ കാറ്റ് എങ്ങനെ?', 9.49, 76.33],
    ['కాకినాడ దగ్గర అలలు ఎలా ఉన్నాయి?', 16.96, 82.24],
    ['మచిలీపట్నంలో గాలి ఎలా ఉంది?', 16.18, 81.14],
    ['વેરાવળ પાસે દરિયો કેવો છે?', 20.91, 70.36],
    ['પોરબંદરમાં પવન કેવો છે?', 21.64, 69.61],
    ['દ્વારકા પાસે મોજાં કેવાં છે?', 22.24, 68.97],
    ['मालवण जवळ लाटा कशा आहेत?', 16.06, 73.47],
    ['रत्नागिरी में लहरें कैसी हैं?', 16.99, 73.31],
    ['ପୁରୀ ପାଖରେ ସମୁଦ୍ର କେମିତି?', 19.81, 85.83],
    ['কাকদ্বীপের কাছে সমুদ্র কেমন?', 21.88, 88.18],
    ['দীঘার কাছে সমুদ্র কেমন?', 21.63, 87.51],
  ] as const
).map(([text, lat, lon]) => ({ text, at: [lat, lon] }));

/** Asked back, never answered for somewhere else. */
export const ASKED_BACK: LocationQuery[] = [
  { text: 'Can I fish near Kovalam?', at: null, kind: 'ambiguous' },
  // One in Odisha and one in the Sundarbans, neither with a known size.
  { text: 'waves near Chandipur', at: null, kind: 'ambiguous' },
  { text: 'waves near Atlantis', at: null, kind: 'unknown' },
  { text: 'waves near Xyzabad', at: null, kind: 'unknown' },
  { text: 'fishing near Colombo', at: null, kind: 'unknown' },
  { text: 'waves near Karachi', at: null, kind: 'unknown' },
  { text: 'waves near Kavaratty', at: null, kind: 'unknown' },
  { text: 'waves near Bengaluru', at: null, kind: 'inland' },
  { text: 'fishing near Hyderabad', at: null, kind: 'inland' },
  { text: 'Any warnings in Kerala?', at: null, kind: 'region' },
  { text: 'waves in Lakshadweep', at: null, kind: 'region' },
];

/** A shared name settled by the state or district said with it. */
export const SETTLED_BY_STATE: LocationQuery[] = [
  { text: 'waves near Kovalam, Kerala', at: [8.4, 76.98], state: 'Kerala' },
  { text: 'waves near Kovalam in Tamil Nadu', at: [12.79, 80.25], state: 'Tamil Nadu' },
  { text: 'waves near Kovalam, Chengalpattu', at: [12.79, 80.25], state: 'Tamil Nadu' },
];
