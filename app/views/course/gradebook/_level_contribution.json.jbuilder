# frozen_string_literal: true
# Level-contribution shape for a present LevelConfig, rendered by the gradebook index
# (enabled branch). update_weights responds with the same index view.
json.enabled level_config.enabled
json.formula level_config.formula
json.weight level_config.weight.to_f
json.show level_config.show
json.clamp level_config.clamp
