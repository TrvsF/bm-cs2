import { Console, Entities, Instance } from "cs_script/point_script";
import type { Entity, CSPlayerPawn, TraceResult } from "cs_script/point_script";
import { LogPrefix, ETeam, VectorMath, ForEachLivePawn, GetChestPosition } from "./bm_core";
import type { FVector } from "./bm_core";

// Types ///////////////////////////////////////////////////////////////////////////////////////////

export interface FDoorSettings
{
	readonly TerroristDoorName: string;
	readonly CounterTerroristDoorName: string;
	readonly AnyTeamDoorName: string;
	readonly OpenSpeed: number;
	readonly OpenHeight: number;
	readonly OpenRadius: number;
}

interface FDoor
{
	readonly Entity: Entity;
	readonly Team: ETeam | undefined;
	readonly Closed: FVector;
	Height: number;
}

// Data ////////////////////////////////////////////////////////////////////////////////////////////

export const DoorSettings: FDoorSettings =
{
	TerroristDoorName: "door_t",
	CounterTerroristDoorName: "door_ct",
	AnyTeamDoorName: "door_all",
	OpenSpeed: 400,
	OpenHeight: 128,
	OpenRadius: 160,
};

const RescanInterval: number = 1;
const UnderDoorHalfWidth: number = 15;
const UnderDoorStartHeight: number = 2;
const PlayerHeight: number = 72;

let GDoors: FDoor[] = [];
let GNextScanTime: number = 0;
let GLastScanReport: string = "";

// Doors ///////////////////////////////////////////////////////////////////////////////////////////

export function TickDoors(Now: number, DeltaTime: number): void
{
	if (Now >= GNextScanTime)
	{
		GNextScanTime = Now + RescanInterval;
		ScanDoors();
	}

	for (const Door of GDoors)
	{
		if (!Door.Entity.IsValid())
		{
			continue;
		}
		const bOpening: boolean = IsWanted(Door) || (Door.Height > 0 && IsBlocked(Door));
		const Height: number = Math.min(DoorSettings.OpenHeight, Math.max(0, Door.Height + (bOpening ? 1 : -1) * DoorSettings.OpenSpeed * DeltaTime));
		if (Height !== Door.Height)
		{
			Door.Height = Height;
			Door.Entity.Move({ position: VectorMath.Add(Door.Closed, { x: 0, y: 0, z: Height }) });
		}
	}
}

export function ResetDoors(): void
{
	for (const Door of GDoors)
	{
		if (Door.Entity.IsValid())
		{
			Door.Entity.Teleport({ position: Door.Closed });
		}
		Door.Height = 0;
	}
	GNextScanTime = 0;
}

function IsWanted(Door: FDoor): boolean
{
	let bWanted: boolean = false;
	ForEachLivePawn((Pawn: CSPlayerPawn): void =>
	{
		bWanted ||= (Door.Team === undefined || Pawn.GetTeamNumber() === Door.Team) && IsNear(Door, Pawn);
	});
	return bWanted;
}

// Anyone standing under the door holds it up, so it never shuts on them
function IsBlocked(Door: FDoor): boolean
{
	let bBlocked: boolean = false;
	ForEachLivePawn((Pawn: CSPlayerPawn): void =>
	{
		if (bBlocked || !IsNear(Door, Pawn))
		{
			return;
		}
		const Start: FVector = VectorMath.Add(Pawn.GetAbsOrigin(), { x: 0, y: 0, z: UnderDoorStartHeight });
		const Above: TraceResult = Instance.TraceBox(
		{
			mins: { x: -UnderDoorHalfWidth, y: -UnderDoorHalfWidth, z: 0 },
			maxs: { x: UnderDoorHalfWidth, y: UnderDoorHalfWidth, z: 1 },
			start: Start,
			end: VectorMath.Add(Start, { x: 0, y: 0, z: PlayerHeight + DoorSettings.OpenHeight }),
			ignorePlayers: true,
		});
		bBlocked = Above.hitEntity === Door.Entity;
	});
	return bBlocked;
}

function IsNear(Door: FDoor, Pawn: CSPlayerPawn): boolean
{
	return VectorMath.Size(VectorMath.Subtract(GetChestPosition(Pawn), Door.Closed)) <= DoorSettings.OpenRadius;
}

function ScanDoors(): void
{
	GDoors = GDoors.filter((Door: FDoor): boolean =>
	{
		return Door.Entity.IsValid();
	});
	AddDoors(DoorSettings.TerroristDoorName, ETeam.Terrorist);
	AddDoors(DoorSettings.CounterTerroristDoorName, ETeam.CounterTerrorist);
	AddDoors(DoorSettings.AnyTeamDoorName, undefined);

	const Report: string = GDoors.length > 0
		? `doors: ${CountDoors(ETeam.Terrorist)} for Ts, ${CountDoors(ETeam.CounterTerrorist)} for CTs, ${CountDoors(undefined)} for anyone`
		: "";
	if (Report !== "" && Report !== GLastScanReport)
	{
		Console.Log(`${LogPrefix} ${Report}`);
	}
	GLastScanReport = Report;
}

function AddDoors(Name: string, Team: ETeam | undefined): void
{
	for (const Ent of Entities.FindByName(`${Name}*`))
	{
		const bKnown: boolean = GDoors.some((Door: FDoor): boolean =>
		{
			return Door.Entity === Ent;
		});
		if (!bKnown && Ent.IsValid())
		{
			GDoors.push({ Entity: Ent, Team: Team, Closed: Ent.GetAbsOrigin(), Height: 0 });
		}
	}
}

function CountDoors(Team: ETeam | undefined): number
{
	return GDoors.filter((Door: FDoor): boolean =>
	{
		return Door.Team === Team;
	}).length;
}
