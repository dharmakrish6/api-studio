/* Mock data engine — powers {{$dynamic}} variables and the Mock Data generator view. */
const Mock = (() => {
  const FIRST = ['Aarav','Diya','Kabir','Meera','Vihaan','Ananya','Arjun','Isha','Rohan','Sana','Dev','Priya','Karan','Nisha','Aditya','Tara','Ravi','Lakshmi','Nikhil','Pooja','Liam','Olivia','Noah','Emma','Ethan','Ava','Lucas','Mia','Mason','Sofia'];
  const LAST = ['Sharma','Iyer','Patel','Reddy','Nair','Kumar','Das','Menon','Gupta','Rao','Singh','Bose','Joshi','Kulkarni','Pillai','Smith','Johnson','Brown','Garcia','Miller','Davis','Wilson','Anderson','Taylor'];
  const CITIES = ['Bengaluru','Chennai','Mumbai','Delhi','Hyderabad','Pune','Kochi','Jaipur','Kolkata','London','Berlin','Tokyo','Singapore','Sydney','Toronto','Austin','Amsterdam','Dubai'];
  const COUNTRIES = ['India','United States','Germany','Japan','Singapore','Australia','Canada','Netherlands','United Kingdom','France','Brazil','Vietnam'];
  const COMPANIES = ['Nimbus Labs','Vertex Systems','BlueOrbit','Craftware','Zenith Motors','PixelForge','Quantify','Northwind','HelioSoft','DataSprout'];
  const JOBS = ['QA Engineer','SDET','Backend Developer','Product Manager','DevOps Engineer','UX Designer','Data Analyst','Test Architect','Mobile Developer','Support Lead'];
  const WORDS = ['signal','matrix','vector','beacon','harbor','copper','onyx','falcon','ember','delta','quartz','lumen','cobalt','summit','ripple','zephyr','anchor','prism','cedar','nova'];
  const STREETS = ['MG Road','Church Street','Elm Street','Baker Street','Ocean Drive','Hill View','Park Avenue','Lake Road','Station Road','Palm Grove'];
  const DOMAINS = ['example.com','mailinator.com','testmail.dev','qa-lab.io','inbox.test'];

  const ri = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
  const pick = arr => arr[ri(0, arr.length - 1)];
  const pad = (n, w = 2) => String(n).padStart(w, '0');

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    }));

  const firstName = () => pick(FIRST);
  const lastName = () => pick(LAST);
  const fullName = () => `${firstName()} ${lastName()}`;
  const email = () => `${firstName().toLowerCase()}.${lastName().toLowerCase()}${ri(1, 999)}@${pick(DOMAINS)}`;
  const phone = () => `+91 ${ri(70000, 99999)} ${ri(10000, 99999)}`;
  const sentence = (n = ri(6, 12)) => {
    const s = Array.from({ length: n }, () => pick(WORDS)).join(' ');
    return s.charAt(0).toUpperCase() + s.slice(1) + '.';
  };
  const dateBetween = (fromDays, toDays) => {
    const d = new Date(Date.now() + ri(fromDays, toDays) * 86400000);
    return d.toISOString().slice(0, 10);
  };

  /* ---- dynamic {{$...}} variables usable anywhere in a request ---- */
  const dynamics = {
    '$uuid':        () => uuid(),
    '$guid':        () => uuid(),
    '$timestamp':   () => String(Math.floor(Date.now() / 1000)),
    '$timestampMs': () => String(Date.now()),
    '$isoDate':     () => new Date().toISOString(),
    '$date':        () => new Date().toISOString().slice(0, 10),
    '$time':        () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; },
    '$randomInt':   () => String(ri(0, 1000)),
    '$randomFloat': () => (Math.random() * 1000).toFixed(2),
    '$randomPrice': () => (ri(100, 99999) / 100).toFixed(2),
    '$randomBool':  () => String(Math.random() < 0.5),
    '$randomName':  () => fullName(),
    '$randomFirstName': () => firstName(),
    '$randomLastName':  () => lastName(),
    '$randomEmail': () => email(),
    '$randomPhone': () => phone(),
    '$randomCity':  () => pick(CITIES),
    '$randomCountry': () => pick(COUNTRIES),
    '$randomCompany': () => pick(COMPANIES),
    '$randomJobTitle': () => pick(JOBS),
    '$randomWord':  () => pick(WORDS),
    '$randomSentence': () => sentence(),
    '$randomColor': () => '#' + ri(0, 0xFFFFFF).toString(16).padStart(6, '0'),
    '$randomIP':    () => `${ri(1, 254)}.${ri(0, 254)}.${ri(0, 254)}.${ri(1, 254)}`,
    '$randomUrl':   () => `https://${pick(WORDS)}.${pick(DOMAINS)}/${pick(WORDS)}`,
    '$randomUserName': () => `${firstName().toLowerCase()}_${pick(WORDS)}${ri(1, 99)}`
  };

  /* ---- field types for the Mock Data generator view ---- */
  const fieldTypes = {
    uuid:      { label: 'UUID',        gen: () => uuid() },
    fullName:  { label: 'Full name',   gen: () => fullName() },
    firstName: { label: 'First name',  gen: () => firstName() },
    lastName:  { label: 'Last name',   gen: () => lastName() },
    email:     { label: 'Email',       gen: () => email() },
    phone:     { label: 'Phone',       gen: () => phone() },
    username:  { label: 'Username',    gen: () => dynamics['$randomUserName']() },
    integer:   { label: 'Integer (0–1000)', gen: () => ri(0, 1000) },
    price:     { label: 'Price',       gen: () => Number((ri(100, 99999) / 100).toFixed(2)) },
    boolean:   { label: 'Boolean',     gen: () => Math.random() < 0.5 },
    city:      { label: 'City',        gen: () => pick(CITIES) },
    country:   { label: 'Country',     gen: () => pick(COUNTRIES) },
    address:   { label: 'Street address', gen: () => `${ri(1, 300)} ${pick(STREETS)}` },
    company:   { label: 'Company',     gen: () => pick(COMPANIES) },
    jobTitle:  { label: 'Job title',   gen: () => pick(JOBS) },
    sentence:  { label: 'Sentence',    gen: () => sentence() },
    word:      { label: 'Word',        gen: () => pick(WORDS) },
    isoDate:   { label: 'ISO datetime (now)', gen: () => new Date().toISOString() },
    pastDate:  { label: 'Past date',   gen: () => dateBetween(-720, -1) },
    futureDate:{ label: 'Future date', gen: () => dateBetween(1, 720) },
    color:     { label: 'Hex color',   gen: () => dynamics['$randomColor']() },
    ip:        { label: 'IP address',  gen: () => dynamics['$randomIP']() },
    url:       { label: 'URL',         gen: () => dynamics['$randomUrl']() }
  };

  function generateDataset(fields, count) {
    const rows = [];
    for (let i = 0; i < count; i++) {
      const row = {};
      fields.forEach(f => {
        if (!f.name) return;
        row[f.name] = f.type === 'index' ? i + 1 : (fieldTypes[f.type] ? fieldTypes[f.type].gen() : null);
      });
      rows.push(row);
    }
    return rows;
  }

  return { dynamics, fieldTypes, generateDataset, uuid };
})();

/* Node (CLI) export — ignored by browsers */
if (typeof module !== "undefined" && module.exports) module.exports = Mock;
