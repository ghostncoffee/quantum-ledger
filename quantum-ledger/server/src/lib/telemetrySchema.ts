// Adapted from the Star Citizen SDK, release sc-5.0.4.
// Copyright Cloud Imperium Games. Licensed under the Star Citizen Developer Terms
// and Licence: see third_party/starcitizen-sdk.
//
// Cut down to the fields the app reads. Protobuf skips fields that aren't declared,
// so vitals, weapons, flight data and the rest of each frame are never decoded.
// Kept as a string because tsc does not copy .proto files into dist.
import protobuf from 'protobufjs';

const SCHEMA = `
syntax = "proto3";
package sc.game.telemetry.v1;

message TelemetryStreamResponse {
  FrameHeader header = 1;
  ActorFrame actor = 6;
  GameFrame game = 9;
}
message FrameHeader { uint64 sequence = 1; }
message GameFrame {
  GameState state = 1;
  string game_mode = 3;
}
enum GameState {
  GAME_STATE_UNSPECIFIED = 0;
  GAME_STATE_FRONT_END = 1;
  GAME_STATE_LOADING = 2;
  GAME_STATE_IN_GAME = 3;
}
message ActorFrame { ActorState state = 2; }
message ActorState {
  int64 uec_balance = 4;
  ActorLocation location = 6;
  string player_name = 9;
}
message ActorLocation { repeated LocationName hierarchy = 1; }
message LocationName {
  string id = 1;
  string display_name = 2;
}
`;

export const STREAM_PATH = '/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream';

const root = protobuf.parse(SCHEMA, { keepCase: true }).root;
export const FrameType = root.lookupType('sc.game.telemetry.v1.TelemetryStreamResponse');

export interface TelemetryFrame {
  sequence: number;
  inGame: boolean;
  gameMode: string;
  /** Null while there is no player, e.g. in the main menu. */
  player: { name: string; balance: number; location: string | null } | null;
}

export function decodeFrame(bytes: Uint8Array): TelemetryFrame {
  const f = FrameType.toObject(FrameType.decode(bytes), { longs: Number, enums: String, defaults: true }) as any;
  const state = f.actor?.state;
  const places: Array<{ display_name: string }> = state?.location?.hierarchy ?? [];
  // Outermost first. A lone entry is just the star system, which is too vague to fill in.
  const place = places.length > 1 ? places[places.length - 1].display_name.trim() : '';
  return {
    sequence: f.header?.sequence ?? 0,
    inGame: f.game?.state === 'GAME_STATE_IN_GAME',
    gameMode: f.game?.game_mode ?? '',
    player: state ? { name: state.player_name, balance: state.uec_balance, location: place || null } : null,
  };
}
