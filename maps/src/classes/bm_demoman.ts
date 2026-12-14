import { CSInputs } from "cs_script/point_script";
import type { CSPlayerPawn, TraceResult } from "cs_script/point_script";
import { bDebug, TickInterval, GetTeamColor, GetOrCreate, IsTeammate, IsPlayerPawn, IsInputDown, ForEachLivePawn, DrawDebugSphere } from "../bm_core";
import { VectorMath } from "../bm_core";
import type { FVector, FColor } from "../bm_core";
import { LaunchProjectile, MoveProjectile, MoveBouncingProjectile, DrawMissingProjectile, DestroyProjectile, DestroyProjectiles, TintProjectile, SetProjectileLit, IsBlinkOn, MakeShootable, Explode } from "../bm_combat";
import type { FProjectile, FBouncingProjectile, FBounceSettings, FDamageFalloff } from "../bm_combat";
import { TF2PipeFalloff, PlayerClass, GetProjectileBotShot } from "../bm_classes";
import type { FClassSettings, FHudCounter, FBotShot } from "../bm_classes";

// Types ///////////////////////////////////////////////////////////////////////////////////////////

export interface FDemoSettings extends FClassSettings
{
	readonly PipeLaunchSpeed: number,
	readonly PipeLaunchUp: number,
	readonly PipeRadius: number,
	readonly PipeDamage: number,
	readonly PipeDirectHitScale: number,
	readonly PipeRolledDamageScale: number,
	readonly PipeKnockback: number,
	readonly PipeFalloff: FDamageFalloff | undefined,
	readonly PipeFuseTime: number,
	readonly PipeBounce: FBounceSettings,
	readonly StickyDetonateKey: CSInputs;
	readonly StickyMax: number;
	readonly StickyArmTime: number;
	readonly StickyLaunchSpeed: number;
	readonly StickyMaxLaunchSpeed: number;
	readonly StickyLaunchUp: number;
	readonly StickyRadius: number;
	readonly StickyDamage: number;
	readonly StickyKnockback: number;
	readonly StickyFalloff: FDamageFalloff | undefined;
	readonly StickyFalloffTime: number;
	readonly StickyShootRadius: number;
	readonly StickyWeight: number;
	readonly StickyLightFlashTime: number;
}

export interface FPipe extends FBouncingProjectile
{
}

export interface FStickyBomb extends FProjectile
{
	bStuck: boolean;
	ArmedAt: number;
	bTintedArmed: boolean;
}

interface FDemoPlayerState
{
	Stickies: FStickyBomb[];
}

// Data ////////////////////////////////////////////////////////////////////////////////////////////

const TF2StickyFalloff: FDamageFalloff = { RampUp: 1.1, FallOff: 0.9, OptimalDistance: 512 };

export const DemoSettings: FDemoSettings =
{
	DisplayName: "Exploder",
	PickFxTemplate: "demo_pick_template",
	Primary: "weapon_sawedoff",
	Secondary: "weapon_deagle",
	Melee: "",
	Health: 130,
	SizeScale: 1.2,
	Model: "agents/models/otakku/homer_simpson/homer_simpson.vmdl",
	PrimaryLauncher:
	{
		FireInterval: 0.66,
		ClipSize: 6,
		ReloadFirstTime: 1.09,
		ReloadEachTime: 0.67,
		ChargeTime: 4,
		bFireOnRelease: true,
		DeployTime: 0.1,
		FireFxTemplate: "sticky_fire_template",
		ReloadFxTemplate: "sticky_reload_template",
	},
	SecondaryLauncher:
	{
		FireInterval: 0.66,
		ClipSize: 4,
		ReloadFirstTime: 1.24,
		ReloadEachTime: 0.8,
		ChargeTime: 0,
		DeployTime: 0.1,
		FireFxTemplate: "pipe_fire_template",
		ReloadFxTemplate: "pipe_reload_template",
	},
	
	StickyDetonateKey: CSInputs.ATTACK2,
	StickyMax: 6,
	StickyArmTime: 0.8,
	StickyLaunchSpeed: 900,
	StickyMaxLaunchSpeed: 2400,
	StickyLaunchUp: 150,
	StickyRadius: 160,
	StickyDamage: 90,
	StickyKnockback: 450,
	StickyFalloff: TF2StickyFalloff,
	StickyFalloffTime: 5,
	StickyShootRadius: 12,
	StickyWeight: 1,
	StickyLightFlashTime: 0.15,
	PipeLaunchSpeed: 1337,
	PipeLaunchUp: 150,
	PipeRadius: 160,
	PipeDamage: 75,
	PipeDirectHitScale: 1.2,
	PipeRolledDamageScale: 0.6,
	PipeKnockback: 500,
	PipeFalloff: TF2PipeFalloff,
	PipeFuseTime: 1.6,
	PipeBounce:
	{
		Restitution: 0.2,
		ImpactFriction: 0.5,
		RollFriction: 1200,
		SettleSpeed: 100,
	},
};

const StickyTemplateName: string = "sticky_template";
const PipeTemplateName: string = "pipe_template";
const UnarmedStickyColor: FColor = { r: 240, g: 240, b: 240 };
const BotStickyTriggerScale: number = 0.6;

// Demoman /////////////////////////////////////////////////////////////////////////////////////////

export class DemomanClass extends PlayerClass<FDemoSettings>
{
	private PlayerStates: Map<number, FDemoPlayerState> = new Map<number, FDemoPlayerState>();
	private Pipes: FPipe[] = [];

	constructor()
	{
		super(DemoSettings);
	}

	// A bot sets its stickies off once an enemy is well inside the blast of an armed one
	public override TickBot(Pawn: CSPlayerPawn, Slot: number, Now: number, Enemy: CSPlayerPawn | undefined): number
	{
		const State: FDemoPlayerState | undefined = this.PlayerStates.get(Slot);
		if (!State)
		{
			return 0;
		}
		const Reach: number = this.Settings.StickyRadius * BotStickyTriggerScale;
		let bTrigger: boolean = false;
		ForEachLivePawn((Other: CSPlayerPawn): void =>
		{
			if (bTrigger || Other === Pawn || IsTeammate(Other, Pawn))
			{
				return;
			}
			const Spot: FVector = Other.GetAbsOrigin();
			bTrigger = State.Stickies.some((Sticky: FStickyBomb): boolean =>
			{
				return Now >= Sticky.ArmedAt && VectorMath.Size(VectorMath.Subtract(Sticky.Position, Spot)) <= Reach;
			});
		});
		return bTrigger ? this.Settings.StickyDetonateKey : 0;
	}

	public override GetBotShot(WeaponName: string): FBotShot | undefined
	{
		return WeaponName === this.Settings.Primary
			? GetProjectileBotShot(this.Settings.StickyDamage, this.Settings.StickyRadius, { Speed: this.Settings.StickyLaunchSpeed, UpSpeed: this.Settings.StickyLaunchUp, GravityScale: 1 })
			: GetProjectileBotShot(this.Settings.PipeDamage, this.Settings.PipeRadius, { Speed: this.Settings.PipeLaunchSpeed, UpSpeed: this.Settings.PipeLaunchUp, GravityScale: 1 });
	}

	public override OnPrimaryFire(Pawn: CSPlayerPawn, Slot: number, Now: number, ChargeFraction: number): void
	{
		const Speed: number = this.Settings.StickyLaunchSpeed + (this.Settings.StickyMaxLaunchSpeed - this.Settings.StickyLaunchSpeed) * ChargeFraction;
		const Sticky: FStickyBomb =
		{
			...LaunchProjectile(Pawn, Speed, this.Settings.StickyLaunchUp, 1, StickyTemplateName),
			bStuck: false,
			ArmedAt: Now + this.Settings.StickyArmTime,
			bTintedArmed: false,
		};
		TintProjectile(Sticky, UnarmedStickyColor);
		MakeShootable(Sticky, this.Settings.StickyShootRadius, this.Settings.StickyWeight, (Push: FVector): void =>
		{
			Sticky.Velocity = Sticky.bStuck ? Push : VectorMath.Add(Sticky.Velocity, Push);
			Sticky.bStuck = false;
		});

		const State: FDemoPlayerState = this.GetPlayerState(Slot);
		State.Stickies.push(Sticky);
		if (!bDebug)
		{
			while (State.Stickies.length > this.Settings.StickyMax)
			{
				const Oldest: FStickyBomb | undefined = State.Stickies.shift();
				if (Oldest)
				{
					DestroyProjectile(Oldest);
				}
			}
		}
	}

	public override OnSecondaryFire(Pawn: CSPlayerPawn, Slot: number, Now: number): void
	{
		const Pipe: FPipe =
		{
			...LaunchProjectile(Pawn, this.Settings.PipeLaunchSpeed, this.Settings.PipeLaunchUp, 1, PipeTemplateName),
			bTouchedWorld: false,
			GroundNormal: undefined,
		};
		this.Pipes.push(Pipe);
	}

	public override TickWorld(Now: number, DeltaTime: number): void
	{
		this.Pipes = this.Pipes.filter((Pipe: FPipe): boolean =>
		{
			return this.StepPipe(Pipe, Now, DeltaTime);
		});
	}

	public override TickPlayer(Pawn: CSPlayerPawn, Slot: number, Now: number, DeltaTime: number): void
	{
		const State: FDemoPlayerState = this.GetPlayerState(Slot);
		State.Stickies = State.Stickies.filter((Sticky: FStickyBomb): boolean =>
		{
			return !Sticky.bDestroyed;
		});
		for (const Sticky of State.Stickies)
		{
			if (!Sticky.bStuck && MoveProjectile(Sticky, DeltaTime, false))
			{
				Sticky.bStuck = true;
			}
		}

		for (const Sticky of State.Stickies)
		{
			const bArmed: boolean = Now >= Sticky.ArmedAt;
			if (Sticky.Models.length === 0)
			{
				DrawDebugSphere({ center: Sticky.Position, radius: 4, duration: TickInterval * 2, color: bArmed ? GetTeamColor(Pawn) : UnarmedStickyColor });
				continue;
			}
			if (bArmed && !Sticky.bTintedArmed)
			{
				TintProjectile(Sticky, GetTeamColor(Pawn));
				Sticky.bTintedArmed = true;
			}
			SetProjectileLit(Sticky, IsBlinkOn(Now - Sticky.ArmedAt, this.Settings.StickyLightFlashTime, 0), GetTeamColor(Pawn));
		}

		// Held, not pressed: stickies still arming when the key went down go off as soon as they are armed
		if (!IsInputDown(Pawn, this.Settings.StickyDetonateKey))
		{
			return;
		}

		const StillArming: FStickyBomb[] = [];
		for (const Sticky of State.Stickies)
		{
			if (Now < Sticky.ArmedAt)
			{
				StillArming.push(Sticky);
				continue;
			}
			DestroyProjectile(Sticky);
			const bYoungSticky: boolean = Now - Sticky.SpawnedAt < this.Settings.StickyFalloffTime;
			const RangeFalloff: FDamageFalloff | undefined = bYoungSticky ? this.Settings.StickyFalloff : undefined;
			Explode(Sticky.Position, Pawn, this.Settings.StickyRadius, this.Settings.StickyDamage, this.Settings.StickyKnockback, RangeFalloff);
		}
		State.Stickies = StillArming;
	}

	public override OnRoundStart(): void
	{
		for (const Slot of this.PlayerStates.keys())
		{
			this.ClearPlayer(Slot);
		}
		DestroyProjectiles(this.Pipes);
		this.Pipes = [];
	}

	public override ClearPlayer(Slot: number): void
	{
		const State: FDemoPlayerState | undefined = this.PlayerStates.get(Slot);
		if (!State)
		{
			return;
		}
		DestroyProjectiles(State.Stickies);
		this.PlayerStates.delete(Slot);
	}

	public override GetHudCounter(Slot: number): FHudCounter | undefined
	{
		const State: FDemoPlayerState | undefined = this.PlayerStates.get(Slot);
		return { Label: "Stickies", Count: State ? State.Stickies.length : 0, Max: bDebug ? 0 : this.Settings.StickyMax };
	}

	private GetPlayerState(Slot: number): FDemoPlayerState
	{
		return GetOrCreate(this.PlayerStates, Slot, (): FDemoPlayerState =>
		{
			return { Stickies: [] };
		});
	}

	private StepPipe(Pipe: FPipe, Now: number, DeltaTime: number): boolean
	{
		if (!Pipe.Owner.IsValid())
		{
			DestroyProjectile(Pipe);
			return false;
		}

		if (Now - Pipe.SpawnedAt >= this.Settings.PipeFuseTime)
		{
			this.DetonatePipe(Pipe, undefined);
			return false;
		}
		const Hit: TraceResult | undefined = MoveBouncingProjectile(Pipe, DeltaTime, !Pipe.bTouchedWorld, this.Settings.PipeBounce);
		if (Hit)
		{
			this.DetonatePipe(Pipe, IsPlayerPawn(Hit.hitEntity) ? Hit.hitEntity : undefined);
			return false;
		}

		DrawMissingProjectile(Pipe);
		return true;
	}

	private DetonatePipe(Pipe: FPipe, Struck: CSPlayerPawn | undefined): void
	{
		DestroyProjectile(Pipe);
		const Damage: number = this.Settings.PipeDamage * (Pipe.bTouchedWorld ? this.Settings.PipeRolledDamageScale : 1);
		Explode(Pipe.Position, Pipe.Owner, this.Settings.PipeRadius, Damage, this.Settings.PipeKnockback, this.Settings.PipeFalloff, undefined, Pipe.bTouchedWorld ? undefined : Struck, this.Settings.PipeDirectHitScale);
	}
}