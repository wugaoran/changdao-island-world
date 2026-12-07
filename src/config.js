// src/config.js — single source of truth shared by every module. Do not fork these constants.
export const WORLD = {
  seed: 20261207,
  seaLevel: 0,
  waterDeep: -14,
  worldSize: 9000,
  oceanSegments: 220,
  islandRadius: 190,
  gravity: 9.81,
};

export const TIME = { startHour: 9.0, dayLengthSec: 300, auto: true };

// Palette derived from the 长岛闲海民宿 papercraft study (北方海是灰绿, not tropical blue).
export const PALETTE = {
  seaShallow: '#8fb0aa', seaMid: '#67837f', seaDeep: '#3f5a58', foam: '#f4f7f2',
  sand: '#e5d7b2', sandWet: '#cdbf9b', grass: '#b9c08a', grassDry: '#dbcfae',
  rock: '#a2957f', rockDark: '#6f6658',
  roofTile: '#b5452f', stoneWall: '#d8ccb6', wood: '#8a6a4a', woodDark: '#5d4632',
  buoy: '#dd6539', windowGlow: '#ffc76a', lantern: '#ff9d4a',
  hullRed: '#9d3a2c', hullBlack: '#2b2b2e', deckGrey: '#8d9296', cabinWhite: '#ecebe6',
};

export const HOMESTAY = { name: '长岛闲海民宿', tagline: '胶东红瓦石屋 · 码头 · 灯塔' };

export const BOAT = {
  length: 9.2, beam: 3.6, draft: 0.95, freeboard: 1.1,
  maxSpeed: 11, reverseSpeed: 4, accel: 3.2, turnRate: 0.85,
};

export const CREATURES = { fish: 75, turtles: 3, jellyfish: 9, dolphins: 3, seabirds: 14, crabs: 10 };

export const CAMERA_MODES = ['chase', 'helm', 'orbit', 'top'];
