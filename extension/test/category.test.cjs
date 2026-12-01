const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(require('path').join(__dirname,'../content.js'),'utf8');
const fn=src.slice(src.indexOf('  function inferCategory('),src.indexOf('  async function fillCouncilCategory'));
const infer=vm.runInNewContext(fn+';inferCategory');
const labels=['Transport','Freight Elevators','Ship UI','Ships and Vehicles','General UI','Inventory','Quantum Travel / Jump Points','Game Audio','Login and Disconnect Errors','Mining, Refining, and Harvesting','Terminals/Kiosks'];
const cases=[
 [{title:'Elevator does not work'},'Transport'],
 [{title:'Cargo elevator stuck'},'Freight Elevators'],
 [{title:'Tram never arrives'},'Transport'],
 [{title:'Ship HUD is blank'},'Ship UI'],
 [{title:'Quantum jump fails'},'Quantum Travel / Jump Points'],
 [{title:'No audio'},'Game Audio'],
 [{title:'Inventory will not open'},'Inventory'],
 [{title:'Disconnected with 30000'},'Login and Disconnect Errors'],
 [{title:'Problem',description:'Mining laser does not fire'},'Mining, Refining, and Harvesting'],
 [{title:'Bug',steps:'Use the ASOP terminal'},'Terminals/Kiosks'],
 [{title:'Inventory and audio are broken'},null],
 [{title:'aasdasd',description:'something is broken'},null],
 [{title:'Elevator stuck',category:'Inventory'},'Inventory'],
 [{title:'MFD is blank'},'Ship UI'],
];
for(const [report,expected] of cases) assert.equal(infer(report,labels)?.label||null,expected,JSON.stringify(report));
assert.equal(infer({title:'Elevator stuck'},['Inventory']),null);
console.log('15 category classifier checks passed');
