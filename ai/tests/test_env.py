"""KesslerEnv tests (ADR 0008). The replay contract is the one that matters most: whatever the pilot
does, its input log must replay through kessler_sim to the same hash and score, because that is
what makes an AI run a real, verifiable run."""

from __future__ import annotations

import gymnasium as gym
import numpy as np
import pytest
from gymnasium.utils.env_checker import check_env
from kessler_sim import GAME_OVER, replay
from kessler_sim.state import FIRE, LEFT, RIGHT, SHIELD, THRUST_BIT

from kessler_ai import OBS_SIZE, KesslerEnv, action_bits


def rollout(env: KesslerEnv, seed: int, policy_seed: int, decisions: int):
    """Random policy for ``decisions`` steps or until the episode ends. Returns observations and rewards."""
    rng = np.random.default_rng(policy_seed)
    obs, _ = env.reset(seed=seed)
    seen, rewards = [obs], []
    for _ in range(decisions):
        action = rng.integers([3, 2, 2, 2])
        obs, reward, terminated, truncated, _ = env.step(action)
        seen.append(obs)
        rewards.append(reward)
        if terminated or truncated:
            break
    return seen, rewards


def test_passes_the_gymnasium_checker():
    check_env(KesslerEnv(), skip_render_check=True)


def test_is_registered():
    env = gym.make("KesslerRun-v0")
    obs, _ = env.reset(seed=1)
    assert obs.shape == (OBS_SIZE,)


def test_every_action_maps_to_distinct_bits():
    seen = {}
    for turn in range(3):
        for thrust in range(2):
            for fire in range(2):
                for shield in range(2):
                    seen[(turn, thrust, fire, shield)] = action_bits([turn, thrust, fire, shield])
    assert len(set(seen.values())) == 24
    assert seen[(1, 1, 1, 1)] == LEFT | THRUST_BIT | FIRE | SHIELD
    assert seen[(2, 0, 0, 0)] == RIGHT
    assert seen[(0, 0, 0, 0)] == 0


@pytest.mark.parametrize("seed", [0, 7, 12345])
def test_same_seed_and_actions_give_the_same_episode(seed):
    a_obs, a_rew = rollout(KesslerEnv(), seed, policy_seed=3, decisions=400)
    b_obs, b_rew = rollout(KesslerEnv(), seed, policy_seed=3, decisions=400)
    assert a_rew == b_rew
    assert all(np.array_equal(x, y) for x, y in zip(a_obs, b_obs, strict=True))


def test_game_seed_option_picks_the_field():
    env = KesslerEnv()
    _, info = env.reset(options={"game_seed": 42})
    assert info["game_seed"] == 42


@pytest.mark.parametrize("seed", [1, 2, 3, 4, 5])
def test_input_log_replays_to_the_same_hash_and_score(seed):
    env = KesslerEnv(max_ticks=6_000)
    rollout(env, seed, policy_seed=seed, decisions=10_000)
    result = replay(env.game_seed, env.inputs_rle())
    assert result.ticks == len(env.inputs) == env.state.tick
    assert result.final_hash == env.state_hash()
    assert result.score == env.state.score


def test_a_run_to_game_over_terminates_on_that_tick_and_replays():
    # Never firing and always thrusting loses tugs fast, so the game ends well inside the cap.
    env = KesslerEnv()
    env.reset(options={"game_seed": 99})
    terminated = False
    steps = 0
    while not terminated:
        _, _, terminated, truncated, _ = env.step([0, 1, 0, 0])
        assert not truncated
        steps += 1
        assert steps < 20_000
    assert env.state.phase == GAME_OVER
    result = replay(env.game_seed, env.inputs_rle(), stop_at_game_over=True)
    assert result.game_over_tick == env.state.tick  # no input after the game ended
    assert result.final_hash == env.state_hash()


def test_truncates_at_max_ticks():
    env = KesslerEnv(max_ticks=100, frame_skip=4)
    env.reset(seed=0)
    for _ in range(24):
        _, _, terminated, truncated, _ = env.step([0, 0, 0, 1])  # shield only, idle
        assert not truncated and not terminated
    _, _, terminated, truncated, info = env.step([0, 0, 0, 0])
    assert truncated and not terminated
    assert info["tick"] == 100


def test_reward_is_score_in_hundreds_minus_deaths():
    env = KesslerEnv(death_penalty=3.0)
    env.reset(seed=5)
    rng = np.random.default_rng(5)
    total, deaths = 0.0, 0
    for _ in range(3_000):
        _, reward, terminated, truncated, info = env.step(rng.integers([3, 2, 2, 2]))
        total += reward
        deaths += info["deaths"]
        if terminated or truncated:
            break
    assert deaths > 0  # the random policy loses tugs, so the penalty is really exercised
    assert total == pytest.approx(env.state.score / 100.0 - 3.0 * deaths)


def test_observations_stay_inside_the_space_over_long_play():
    env = KesslerEnv()
    seen, _ = rollout(env, seed=11, policy_seed=11, decisions=5_000)
    stacked = np.stack(seen)
    assert stacked.dtype == np.float32
    assert stacked.min() >= -1.0 and stacked.max() <= 1.0
    assert np.isfinite(stacked).all()


def test_rejects_bad_settings():
    with pytest.raises(ValueError):
        KesslerEnv(frame_skip=0)
    with pytest.raises(ValueError):
        KesslerEnv(max_ticks=72_001)
