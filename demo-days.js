export const demoDays = Object.freeze([
  { key: 'coverage', title: 'Crew callout', day: '2030-05-08',
    description: 'One crew loses the morning with three jobs still assigned. Review the open time on the backup crew.' },
  { key: 'route', title: 'Crowded route', day: '2030-05-09',
    description: 'One crew visits three zones with uneven travel times and a narrow arrival window.' },
  { key: 'turnover', title: 'Rental turnovers', day: '2030-05-10',
    description: 'Three fictional units need cleaning during overlapping check-in windows.' },
  { key: 'commercial', title: 'Commercial walkthrough', day: '2030-05-13',
    description: 'A fictional office prospect has two areas and an open service request.' },
  { key: 'large', title: 'Large move-out', day: '2030-05-14',
    description: 'A long single-crew job with multiple work areas, a potential backup crew, and sample job evidence.' },
]);

function addSite(repo, fixture, zones) {
  const id = repo.addCustomer({ name: fixture.customer, reference: fixture.site });
  const location = repo.locations(id)[0].id;
  repo.editLocation(id, location, {
    reference: fixture.site, zoneId: zones[fixture.zone],
    arrivalFrom: fixture.from, arrivalUntil: fixture.until,
    access: fixture.access ?? 'Demo only. Check in with the fictional front desk.',
    notes: fixture.notes ?? 'Use the work areas listed on the job card.',
  }, 'Sample dispatcher');
  repo.setLocationPin(id, location, { column: fixture.pin[0], row: fixture.pin[1] });
  return { id, location };
}

function addJob(repo, fixture, site, crew, date) {
  const quote = repo.addQuote(site.id, {
    locationId: site.location, title: fixture.title, service: fixture.service ?? 'standard',
    squareFeet: fixture.squareFeet ?? 1200, bathrooms: fixture.bathrooms ?? 2,
  });
  repo.decide(quote, 1, 'accepted');
  return repo.scheduleQuote(quote, {
    date, start: fixture.start, duration: fixture.duration ?? 90, crewId: crew,
  });
}

const siteFixtures = [
  { key: 'north', customer: 'Sample North Resident', site: 'North demo house', zone: 'North',
    from: '09:30', until: '10:30', pin: [5, 2] },
  { key: 'west', customer: 'Sample West Resident', site: 'West demo condo', zone: 'West',
    from: '08:30', until: '14:00', pin: [2, 4] },
  { key: 'south', customer: 'Sample South Resident', site: 'South demo townhouse', zone: 'South',
    from: '10:00', until: '13:30', pin: [6, 7] },
];

function setTravelTimes(repo, zones) {
  const directions = [
    ['North', 'West', 25], ['West', 'North', 20],
    ['North', 'South', 40], ['South', 'North', 35],
    ['West', 'South', 30], ['South', 'West', 30],
  ];
  for (const [from, to, minutes] of directions) {
    repo.saveTravelTime({ from: zones[from], to: zones[to], minutes });
  }
  for (const id of Object.values(zones)) repo.saveTravelTime({ from: id, to: id, minutes: 10 });
}

export function seedWorkbenchDays(repo) {
  const zones = Object.fromEntries(['North', 'West', 'South'].map(name =>
    [name, repo.addZone({ name: 'Sample ' + name, description: 'Fictional dispatch region.' })]));
  setTravelTimes(repo, zones);
  const sites = Object.fromEntries(siteFixtures.map(data => [data.key, addSite(repo, data, zones)]));
  const defaultCrew = repo.crews().find(crew => crew.name === 'Default crew').id;
  const otherCrew = repo.crews().find(crew => crew.name === 'Demo crew B').id;
  const days = Object.fromEntries(demoDays.map(demo => [demo.key, demo.day]));
  const coverage = [
    { site: 'north', title: 'Morning house upkeep', start: '08:00', duration: 60 },
    { site: 'west', title: 'Condo maintenance', start: '09:00', duration: 90 },
    { site: 'south', title: 'Townhouse upkeep', start: '10:30', duration: 90 },
  ];
  for (const job of coverage) addJob(repo, job, sites[job.site], defaultCrew, days.coverage);
  repo.addCrewTimeOff(defaultCrew, {
    day: days.coverage, from: '08:00', until: '12:00', reason: 'Sample crew callout',
  });

  const route = [
    { site: 'west', title: 'West morning clean', start: '08:30', duration: 60 },
    { site: 'north', title: 'North arrival window', start: '10:00', duration: 90 },
    { site: 'south', title: 'South mid-day clean', start: '12:30', duration: 60 },
    { site: 'west', title: 'West afternoon clean', start: '15:00', duration: 60 },
  ];
  for (const job of route) addJob(repo, job, sites[job.site], otherCrew, days.route);

  const turnover = [
    { site: 'north', title: 'Turnover: North unit', start: '10:00', duration: 90, crew: defaultCrew },
    { site: 'west', title: 'Turnover: West unit', start: '10:30', duration: 90, crew: otherCrew },
    { site: 'south', title: 'Turnover: South unit', start: '12:00', duration: 90, crew: defaultCrew },
  ];
  for (const job of turnover) addJob(repo, job, sites[job.site], job.crew, days.turnover);

  const office = addSite(repo, {
    customer: 'Sample Office Portfolio', site: 'Fictional office suite', zone: 'North',
    from: '14:00', until: '17:00', pin: [5, 3],
    notes: 'Discuss the shared kitchen and the meeting rooms separately.',
  }, zones);
  repo.addLocationArea(office.id, office.location, { name: 'Meeting rooms', kind: 'office',
    squareFeet: '900', notes: 'Reset tables and clean shared surfaces.' });
  repo.addLocationArea(office.id, office.location, { name: 'Shared kitchen', kind: 'kitchen',
    squareFeet: '450', notes: 'Pay attention to sinks and shared appliances.' });
  repo.updateContact(office.id, { email: 'office@example.test', preference: 'email' });
  repo.addServiceRequest(office.id, {
    title: 'Office walkthrough', locationId: office.location, service: 'deep',
    squareFeet: 3500, bathrooms: 4, preferredDay: days.commercial, source: 'phone',
    description: 'Ask about work areas, repeat service frequency, and after-hours access.',
  }, 'Sample dispatcher');

  const major = addSite(repo, {
    customer: 'Sample Large Property', site: 'Fictional two-story house', zone: 'West',
    from: '09:00', until: '10:00', pin: [3, 5],
    notes: 'Upstairs and downstairs each need attention before the closing walkthrough.',
  }, zones);
  repo.addLocationArea(major.id, major.location, { name: 'Upstairs', kind: 'living', squareFeet: '1300' });
  repo.addLocationArea(major.id, major.location, { name: 'Downstairs', kind: 'living', squareFeet: '1700' });
  const job = addJob(repo, { title: 'Large move-out clean', service: 'moveout', start: '09:00',
    duration: 240, squareFeet: 3000, bathrooms: 4 }, major, defaultCrew, days.large);
  repo.addJobFile(job, {
    label: 'Sample job image',
    notes: 'Fictional placeholder for testing the job file workflow.',
    type: 'image/png',
    bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAQklEQVR4nGNQrEjAih5+eIkVkaqeYdSCUQuGgAXUMgiX+lELRi0YChZQyyBc6kctGLVgKFhALYNwqR+1YNSCIWABAH8EZmoSA+IoAAAAAElFTkSuQmCC', 'base64'),
  }, 'Sample dispatcher');
}
